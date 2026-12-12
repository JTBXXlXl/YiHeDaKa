/* Isolated PostgreSQL + filesystem OSS substitute; never points at a real bucket. */
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { PrismaClient } = require('@prisma/client');

async function main() {
  const url = new URL(process.env.DATABASE_URL || 'postgresql://invalid');
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/oss_test');
  assert.equal(url.username, 'oss_test');
  const db = new PrismaClient();
  const fixture = path.resolve('scripts', `oss-migration-fixture-${randomUUID()}`);
  const root = path.join(fixture, 'local');
  const remote = path.join(fixture, 'fake-cloud');
  const manifest = path.join(fixture, 'manifest.json');
  const preload = path.join(fixture, 'fake-oss.cjs');
  const uid = randomUUID();
  const sid = randomUUID();
  const fid = randomUUID();
  const key = `sealed/${randomUUID()}/uploads/${uid}/${randomUUID()}/${sid}.png`;
  const bytes = Buffer.from('isolated fixture bytes');
  const sha = createHash('sha256').update(bytes).digest('hex');
  try {
    assert.equal(await db.file.count(), 0);
    assert.equal(await db.uploadSession.count(), 0);
    await fs.mkdir(path.dirname(path.join(root, key)), { recursive: true });
    await fs.mkdir(remote);
    await fs.writeFile(path.join(root, key), bytes);
    await fs.writeFile(
      path.join(root, `${key}.meta.json`),
      JSON.stringify({ sizeBytes: bytes.length, mimeType: 'image/png', etag: sha }),
    );
    // Only this subprocess receives the SDK substitute. Production migration has no mock flag.
    await fs.writeFile(
      preload,
      `
const OSS = require(${JSON.stringify(require.resolve('ali-oss'))});
const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const root = ${JSON.stringify(remote)};
OSS.prototype.getBucketACL = async () => ({ acl: 'private' });
OSS.prototype.getACL = async () => ({ acl: 'private' });
OSS.prototype.head = async function(key) {
  try { const data = await fs.readFile(path.join(root, key)); return { res: { headers: { 'content-length': String(data.length), 'content-type': 'image/png', etag: '"' + createHash('md5').update(data).digest('hex') + '"' } } }; }
  catch(error) { if(error.code === 'ENOENT') throw { status: 404 }; throw error; }
};
OSS.prototype.put = async function(key, filename) { await fs.mkdir(path.dirname(path.join(root, key)), { recursive: true }); await fs.copyFile(filename, path.join(root, key)); };
OSS.prototype.getStream = async function(key) { return { stream: createReadStream(path.join(root, key)) }; };
`,
    );
    await db.user.create({ data: { id: uid, openid: `oss-isolated-${uid}` } });
    await db.uploadSession.create({
      data: {
        id: sid,
        ownerId: uid,
        batchId: randomUUID(),
        requestKey: `oss-test-${sid}`,
        requestHash: 'a'.repeat(64),
        bucket: 'local-private',
        objectKey: key,
        originalName: 'test.png',
        mimeType: 'image/png',
        sizeBytes: bytes.length,
        category: 'IMAGE',
        status: 'UPLOADED',
        etag: sha,
        expiresAt: new Date(0),
        uploadedAt: new Date(),
      },
    });
    await db.file.create({
      data: {
        id: fid,
        uploadSessionId: sid,
        ownerId: uid,
        bucket: 'local-private',
        objectKey: key,
        originalName: 'test.png',
        mimeType: 'image/png',
        sizeBytes: bytes.length,
        category: 'IMAGE',
        etag: sha,
        uploadedAt: new Date(),
      },
    });
    const env = {
      ...process.env,
      COS_MODE: 'local',
      LOCAL_STORAGE_ROOT: path.relative(process.cwd(), root).split(path.sep).join('/'),
      OSS_BUCKET: 'isolated-test-private',
      OSS_REGION: 'oss-cn-hangzhou',
      OSS_ACCESS_KEY_ID: 'fake',
      OSS_ACCESS_KEY_SECRET: 'fake',
      NODE_OPTIONS: '',
    };
    function run(mode, expected = 0) {
      const result = spawnSync(
        process.execPath,
        ['--require', preload, 'scripts/oss-local-migration.cjs', mode, manifest, '--offline'],
        { env, encoding: 'utf8' },
      );
      assert.equal(result.status, expected, result.stdout + result.stderr);
      return result.stdout + result.stderr;
    }
    run('plan');
    run('copy');
    run('apply');
    const migrated = await db.file.findUniqueOrThrow({ where: { id: fid } });
    assert.equal(migrated.bucket, env.OSS_BUCKET);
    assert.equal(migrated.etag, createHash('md5').update(bytes).digest('hex'));
    assert.equal(
      (await db.uploadSession.findUniqueOrThrow({ where: { id: sid } })).etag,
      migrated.etag,
    );
    assert.equal(await fs.readFile(path.join(root, key), 'utf8'), bytes.toString());
    run('rollback');
    assert.equal((await db.file.findUniqueOrThrow({ where: { id: fid } })).etag, sha);
    assert.equal(
      (await db.uploadSession.findUniqueOrThrow({ where: { id: sid } })).bucket,
      'local-private',
    );
    assert.equal(await db.auditLog.count({ where: { targetType: 'StorageMigration' } }), 2);
    await db.file.update({ where: { id: fid }, data: { mimeType: 'text/plain' } });
    assert.match(run('apply', 1), /ROW_CHANGED_ABORT/);
    assert.equal((await db.file.findUniqueOrThrow({ where: { id: fid } })).bucket, 'local-private');
    console.log('OSS_MIGRATION_POSTGRES_APPLY_ROLLBACK_CONFLICT_PASS');
  } finally {
    const savedManifest = await fs.readFile(manifest, 'utf8').then(JSON.parse).catch(() => null);
    if (savedManifest) await db.auditLog.deleteMany({ where: { targetType: 'StorageMigration', targetId: savedManifest.id } });
    await db.file.deleteMany({ where: { id: fid } });
    await db.uploadSession.deleteMany({ where: { id: sid } });
    await db.user.deleteMany({ where: { id: uid } });
    await db.$disconnect();
    assert.ok(fixture.startsWith(path.resolve('scripts') + path.sep + 'oss-migration-fixture-'));
    await fs.rm(fixture, { recursive: true, force: true });
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
