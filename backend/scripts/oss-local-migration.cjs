/* Offline migration. Never deletes local data or overwrites a different cloud object. */
const { createHash, randomUUID } = require('node:crypto');
const { createReadStream } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');

const serialize = (value) =>
  JSON.stringify(value, (_, item) => (typeof item === 'bigint' ? item.toString() : item));
const check = (value, message) => {
  if (!value) throw new Error(message);
};
const keyPattern =
  /^(?:uploads\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.[a-z0-9]+|sealed\/[0-9a-f-]{36}\/uploads\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.[a-z0-9]+|covers\/[0-9a-f-]{36}\.png|book-covers\/[0-9a-f-]{36}\.(?:png|jpg|webp)|exports\/[0-9a-f-]{36}(?:\/[0-9a-f-]{36})?\.xlsx|book-previews\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[a-f0-9]{8,64}\/page-\d{1,3}\.png)$/;

async function digest(source) {
  const hash = createHash('sha256');
  let size = 0;
  for await (const chunk of source) {
    hash.update(chunk);
    size += chunk.length;
  }
  return { sha256: hash.digest('hex'), size };
}

async function inventory(root) {
  check(
    (await fs.lstat(root)).isDirectory() && !(await fs.lstat(root)).isSymbolicLink(),
    'LOCAL_ROOT_INVALID',
  );
  const objects = [];
  async function walk(directory) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      check(!entry.isSymbolicLink(), 'SYMLINK_NOT_ALLOWED');
      const filename = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.endsWith('.parts')) await walk(filename);
        continue;
      }
      const key = path.relative(root, filename).split(path.sep).join('/');
      if (!keyPattern.test(key)) continue;
      const meta = JSON.parse(await fs.readFile(`${filename}.meta.json`, 'utf8'));
      const actual = await digest(createReadStream(filename));
      check(
        actual.size === meta.sizeBytes && actual.sha256 === meta.etag,
        'LOCAL_CHECKSUM_MISMATCH',
      );
      check(typeof meta.mimeType === 'string' && meta.mimeType.length > 0, 'LOCAL_MIME_MISSING');
      objects.push({ key, size: actual.size, sha256: actual.sha256, mimeType: meta.mimeType });
    }
  }
  // Do not touch other private local directories (notification evidence, temp exports, etc.).
  for (const name of ['uploads', 'sealed', 'covers', 'book-covers', 'exports', 'book-previews']) {
    const directory = path.join(root, name);
    try {
      check(!(await fs.lstat(directory)).isSymbolicLink(), 'SYMLINK_NOT_ALLOWED');
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    await walk(directory);
  }
  return objects.sort((a, b) => a.key.localeCompare(b.key));
}

async function rows(client, model, select) {
  const output = [];
  let cursor;
  for (;;) {
    const page = await client[model].findMany({
      select,
      take: 500,
      orderBy: { id: 'asc' },
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    output.push(...page);
    check(output.length <= 100000, 'SPLIT_MIGRATION_OVER_100000_ROWS');
    if (page.length < 500) return JSON.parse(serialize(output));
    cursor = page.at(-1).id;
  }
}

async function snapshot(db) {
  const common = {
    id: true,
    bucket: true,
    objectKey: true,
    etag: true,
    status: true,
    updatedAt: true,
    sizeBytes: true,
    mimeType: true,
  };
  const files = await rows(db, 'file', common);
  const sessions = await rows(db, 'uploadSession', { ...common, expiresAt: true });
  check(
    [...files, ...sessions].every((row) => row.bucket === 'local-private'),
    'ONLY_LOCAL_SOURCE_SUPPORTED',
  );
  check(
    !sessions.some((row) => row.status === 'PENDING' && Date.parse(row.expiresAt) > Date.now()),
    'WAIT_FOR_PENDING_SESSION_EXPIRY',
  );
  check((await db.uploadStreamLease.count()) === 0, 'UPLOAD_LEASES_REMAIN');
  const books = await rows(db, 'book', { id: true, coverObjectKey: true });
  const videos = await rows(db, 'videoProcessingJob', { id: true, coverObjectKey: true });
  const exports = await rows(db, 'exportJob', {
    id: true,
    objectKey: true,
    status: true,
    expiresAt: true,
  });
  return { files, sessions, books, videos, exports };
}

function validateReferences(snap, objects) {
  const byKey = new Map(objects.map((object) => [object.key, object]));
  const deleted = new Set(
    snap.files.filter((file) => file.status === 'DELETED').map((file) => file.objectKey),
  );
  for (const row of [
    ...snap.files.filter((file) => file.status !== 'DELETED'),
    ...snap.sessions.filter(
      (session) => session.status === 'UPLOADED' && !deleted.has(session.objectKey),
    ),
  ]) {
    const object = byKey.get(row.objectKey);
    check(
      object &&
        String(object.size) === row.sizeBytes &&
        object.mimeType === row.mimeType &&
        (!row.etag || object.sha256 === row.etag),
      'DB_OBJECT_MISMATCH',
    );
  }
  const keys = [...snap.books, ...snap.videos].map((row) => row.coverObjectKey).filter(Boolean);
  keys.push(
    ...snap.exports
      .filter(
        (row) =>
          row.status === 'SUCCEEDED' && (!row.expiresAt || Date.parse(row.expiresAt) > Date.now()),
      )
      .map((row) => row.objectKey)
      .filter(Boolean),
  );
  for (const key of keys) check(byKey.has(key), 'REFERENCED_OBJECT_MISSING');
}

async function verifyRemote(client, object) {
  const head = await client.head(object.key);
  const headers = head.res.headers;
  check(
    Number(headers['content-length']) === object.size &&
      headers['content-type'] === object.mimeType,
    'REMOTE_METADATA_MISMATCH',
  );
  const response = await client.getStream(object.key, {
    timeout: 600000,
    headers: { 'If-Match': headers.etag },
  });
  check(response.stream, 'REMOTE_STREAM_MISSING');
  const actual = await digest(response.stream);
  check(actual.sha256 === object.sha256 && actual.size === object.size, 'REMOTE_CHECKSUM_MISMATCH');
  check((await client.getACL(object.key)).acl === 'private', 'REMOTE_OBJECT_NOT_PRIVATE');
  return String(headers.etag).replaceAll('"', '');
}

async function copyVerified(client, root, object) {
  let exists = true;
  try {
    await client.head(object.key);
  } catch (error) {
    if (error.status === 404) exists = false;
    else throw error;
  }
  if (!exists) {
    await client.put(object.key, path.join(root, ...object.key.split('/')), {
      mime: object.mimeType,
      timeout: 600000,
      headers: { 'x-oss-object-acl': 'private', 'x-oss-forbid-overwrite': 'true' },
    });
  }
  // Existing objects are reusable only if their full content, MIME and private ACL match.
  return verifyRemote(client, object);
}

async function writeNew(filename, value) {
  await fs.writeFile(filename, serialize(value), { flag: 'wx', mode: 0o600 });
}

async function main() {
  const args = process.argv.slice(2);
  const mode = args[0];
  check(
    ['plan', 'copy', 'apply', 'rollback'].includes(mode) && args[1],
    'USAGE: node scripts/oss-local-migration.cjs plan|copy|apply|rollback <manifest.json> [--offline]',
  );
  check(args.length <= 3 && (!args[2] || args[2] === '--offline'), 'UNKNOWN_ARGUMENT');
  const manifestPath = path.resolve(args[1]);
  const root = path.resolve(process.cwd(), process.env.LOCAL_STORAGE_ROOT || 'storage');
  const relRoot = path.relative(process.cwd(), root);
  check(
    relRoot && !relRoot.startsWith('..') && !path.isAbsolute(relRoot),
    'LOCAL_ROOT_OUTSIDE_PROJECT',
  );
  const realRoot = await fs.realpath(root);
  const realRelative = path.relative(await fs.realpath(process.cwd()), realRoot);
  check(
    realRelative && !realRelative.startsWith('..') && !path.isAbsolute(realRelative),
    'LOCAL_ROOT_OUTSIDE_PROJECT',
  );
  const { PrismaClient } = require('@prisma/client');
  const db = new PrismaClient();
  try {
    check(args[2] === '--offline', 'STOP_API_AND_WORKER_THEN_USE_OFFLINE_FLAG');
    if (mode === 'plan') {
      check(
        process.env.COS_MODE !== 'oss' && process.env.COS_MODE !== 'cos',
        'PLAN_REQUIRES_LOCAL_MODE',
      );
      const snap = await snapshot(db);
      const objects = await inventory(root);
      validateReferences(snap, objects);
      const bucket = process.env.OSS_BUCKET;
      const region = process.env.OSS_REGION || 'oss-cn-hangzhou';
      check(
        /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket || '') &&
          /^oss-cn-[a-z0-9-]+$/.test(region),
        'OSS_TARGET_INVALID',
      );
      await writeNew(manifestPath, {
        version: 1,
        id: randomUUID(),
        createdAt: new Date().toISOString(),
        databaseHash: createHash('sha256')
          .update(process.env.DATABASE_URL || '')
          .digest('hex'),
        root,
        bucket,
        region,
        snapshot: snap,
        objects,
      });
      console.log(
        serialize({
          status: 'PLAN_OK',
          objects: objects.length,
          files: snap.files.length,
          sessions: snap.sessions.length,
        }),
      );
      return;
    }
    const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
    check(
      manifest.version === 1 &&
        manifest.root === root &&
        manifest.databaseHash ===
          createHash('sha256')
            .update(process.env.DATABASE_URL || '')
            .digest('hex'),
      'MANIFEST_ENVIRONMENT_MISMATCH',
    );
    check(
      manifest.objects.every((object) => keyPattern.test(object.key)),
      'MANIFEST_KEY_INVALID',
    );
    const local = await inventory(root);
    check(serialize(local) === serialize(manifest.objects), 'LOCAL_INVENTORY_CHANGED');
    if (mode === 'copy') {
      check(
        serialize(await snapshot(db)) === serialize(manifest.snapshot),
        'DATABASE_CHANGED_REPLAN',
      );
      check(
        process.env.OSS_BUCKET === manifest.bucket &&
          (process.env.OSS_REGION || 'oss-cn-hangzhou') === manifest.region,
        'TARGET_MISMATCH',
      );
      check(
        process.env.OSS_ACCESS_KEY_ID && process.env.OSS_ACCESS_KEY_SECRET,
        'OSS_CREDENTIALS_MISSING',
      );
      const OSS = require('ali-oss');
      const client = new OSS({
        bucket: manifest.bucket,
        region: manifest.region,
        secure: true,
        timeout: 15000,
        accessKeyId: process.env.OSS_ACCESS_KEY_ID,
        accessKeySecret: process.env.OSS_ACCESS_KEY_SECRET,
      });
      check((await client.getBucketACL(manifest.bucket)).acl === 'private', 'BUCKET_NOT_PRIVATE');
      const copied = [];
      for (const object of manifest.objects)
        copied.push({ key: object.key, etag: await copyVerified(client, root, object) });
      await writeNew(`${manifestPath}.verified.json`, {
        id: manifest.id,
        manifestHash: createHash('sha256').update(serialize(manifest)).digest('hex'),
        copied,
      });
      console.log(serialize({ status: 'COPY_VERIFIED', objects: copied.length }));
      return;
    }
    const verified = JSON.parse(await fs.readFile(`${manifestPath}.verified.json`, 'utf8'));
    check(
      verified.id === manifest.id &&
        verified.manifestHash === createHash('sha256').update(serialize(manifest)).digest('hex'),
      'VERIFICATION_MISMATCH',
    );
    const etags = new Map(verified.copied.map((object) => [object.key, object.etag]));
    check(
      manifest.objects.length === etags.size &&
        manifest.objects.every((object) => etags.has(object.key)),
      'VERIFICATION_INCOMPLETE',
    );
    if (mode === 'apply') {
      check(
        process.env.OSS_BUCKET === manifest.bucket &&
          (process.env.OSS_REGION || 'oss-cn-hangzhou') === manifest.region,
        'TARGET_MISMATCH',
      );
      check(
        process.env.OSS_ACCESS_KEY_ID && process.env.OSS_ACCESS_KEY_SECRET,
        'OSS_CREDENTIALS_MISSING',
      );
      const OSS = require('ali-oss');
      const client = new OSS({
        bucket: manifest.bucket,
        region: manifest.region,
        secure: true,
        timeout: 15000,
        accessKeyId: process.env.OSS_ACCESS_KEY_ID,
        accessKeySecret: process.env.OSS_ACCESS_KEY_SECRET,
      });
      check((await client.getBucketACL(manifest.bucket)).acl === 'private', 'BUCKET_NOT_PRIVATE');
      for (const object of manifest.objects)
        check(
          (await verifyRemote(client, object)) === etags.get(object.key),
          'REMOTE_ETAG_CHANGED',
        );
    }
    await db.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe(
          'LOCK TABLE files, upload_sessions, upload_stream_leases, books, video_processing_jobs, export_jobs IN EXCLUSIVE MODE',
        );
        // Detect any writes since planning; the lock is only held for metadata updates.
        const currentFiles = await rows(tx, 'file', {
          id: true,
          bucket: true,
          objectKey: true,
          etag: true,
          status: true,
          updatedAt: true,
          sizeBytes: true,
          mimeType: true,
        });
        const currentSessions = await rows(tx, 'uploadSession', {
          id: true,
          bucket: true,
          objectKey: true,
          etag: true,
          status: true,
          updatedAt: true,
          sizeBytes: true,
          mimeType: true,
          expiresAt: true,
        });
        for (const [model, oldRows, currentRows] of [
          ['file', manifest.snapshot.files, currentFiles],
          ['uploadSession', manifest.snapshot.sessions, currentSessions],
        ]) {
          check(oldRows.length === currentRows.length, 'DATABASE_CHANGED');
          for (let i = 0; i < oldRows.length; i++) {
            const old = oldRows[i];
            const current = currentRows[i];
            const targetEtag = etags.get(old.objectKey) || old.etag;
            const expected =
              mode === 'apply' ? old : { ...old, bucket: manifest.bucket, etag: targetEtag };
            check(
              serialize({ ...current, updatedAt: undefined }) ===
                serialize({ ...expected, updatedAt: undefined }),
              'ROW_CHANGED_ABORT',
            );
            if (mode === 'apply')
              check(current.updatedAt === old.updatedAt, 'ROW_TIMESTAMP_CHANGED');
            // Restore original updatedAt on rollback: no API/Worker may resume before acceptance.
            await tx[model].update({
              where: { id: old.id },
              data: {
                bucket: mode === 'apply' ? manifest.bucket : old.bucket,
                etag: mode === 'apply' ? targetEtag : old.etag,
                updatedAt: new Date(old.updatedAt),
              },
            });
          }
        }
        check((await tx.uploadStreamLease.count()) === 0, 'UPLOAD_LEASES_REMAIN');
        for (const [model, name, select] of [
          ['book', 'books', { id: true, coverObjectKey: true }],
          ['videoProcessingJob', 'videos', { id: true, coverObjectKey: true }],
          ['exportJob', 'exports', { id: true, objectKey: true, status: true, expiresAt: true }],
        ])
          check(
            serialize(await rows(tx, model, select)) === serialize(manifest.snapshot[name]),
            'REFERENCE_CHANGED',
          );
        await tx.auditLog.create({
          data: {
            action: mode === 'apply' ? 'STORAGE_OSS_MIGRATED' : 'STORAGE_OSS_ROLLED_BACK',
            targetType: 'StorageMigration',
            targetId: manifest.id,
            requestId: `oss_${manifest.id}`,
            metadata: { objects: manifest.objects.length, bucket: manifest.bucket },
          },
        });
      },
      { timeout: 120000, maxWait: 5000 },
    );
    console.log(
      serialize({
        status:
          mode === 'apply'
            ? 'METADATA_APPLIED_SWITCH_TO_OSS_BEFORE_START'
            : 'METADATA_RESTORED_SWITCH_TO_LOCAL_BEFORE_START',
      }),
    );
  } finally {
    await db.$disconnect();
  }
}

module.exports = { inventory, validateReferences, verifyRemote, copyVerified, digest };
if (require.main === module)
  main().catch((error) => {
    // SDK/Prisma errors can include signed URLs, credentials or connection strings.
    console.error(
      serialize({
        status: 'FAILED',
        reason: /^[A-Z][A-Z0-9_]+$/.test(error.message)
          ? error.message
          : 'MIGRATION_OPERATION_FAILED',
      }),
    );
    process.exitCode = 1;
  });
