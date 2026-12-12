const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, mkdir, writeFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { Readable } = require('node:stream');
const { createHash, randomUUID } = require('node:crypto');
const { inventory, validateReferences, copyVerified } = require('./oss-local-migration.cjs');

test('inventory validates bytes and metadata and fails on missing/corrupt metadata', async () => {
  const root = await mkdtemp(join(tmpdir(), 'easyhe-oss-migration-'));
  const key = `book-covers/${randomUUID()}.png`;
  const data = Buffer.from('private object');
  try {
    await mkdir(join(root, 'book-covers'));
    await writeFile(join(root, key), data);
    await assert.rejects(inventory(root), { code: 'ENOENT' });
    await writeFile(
      join(root, `${key}.meta.json`),
      JSON.stringify({
        sizeBytes: data.length,
        mimeType: 'image/png',
        etag: createHash('sha256').update(data).digest('hex'),
      }),
    );
    assert.equal((await inventory(root))[0].key, key);
    await writeFile(join(root, key), Buffer.from('corrupt object'));
    await assert.rejects(inventory(root), /LOCAL_CHECKSUM_MISMATCH/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('reference validation includes live exports and permits physically deleted files', () => {
  const snap = {
    files: [{ status: 'DELETED', objectKey: 'gone' }],
    sessions: [{ status: 'UPLOADED', objectKey: 'gone' }],
    books: [],
    videos: [],
    exports: [
      {
        status: 'SUCCEEDED',
        objectKey: 'missing',
        expiresAt: new Date(Date.now() + 100000).toISOString(),
      },
    ],
  };
  assert.throws(() => validateReferences(snap, []), /REFERENCED_OBJECT_MISSING/);
  snap.exports = [];
  validateReferences(snap, []);
  snap.files = [{ status: 'BOUND', objectKey: 'missing' }];
  assert.throws(() => validateReferences(snap, []), /DB_OBJECT_MISMATCH/);
});

test('copy reuses only byte-identical private objects and refuses cloud collisions', async () => {
  const data = Buffer.from('same bytes');
  const object = {
    key: `book-covers/${randomUUID()}.png`,
    size: data.length,
    mimeType: 'image/png',
    sha256: createHash('sha256').update(data).digest('hex'),
  };
  let puts = 0;
  let acl = 'private';
  let content = data;
  const client = {
    head: async () => ({
      res: {
        headers: {
          'content-length': String(data.length),
          'content-type': 'image/png',
          etag: '"cloud-etag"',
        },
      },
    }),
    getStream: async () => ({ stream: Readable.from([content]) }),
    getACL: async () => ({ acl }),
    put: async () => {
      puts++;
    },
  };
  assert.equal(await copyVerified(client, '/not-used', object), 'cloud-etag');
  assert.equal(puts, 0);
  content = Buffer.from('corruption');
  await assert.rejects(copyVerified(client, '/not-used', object), /REMOTE_CHECKSUM_MISMATCH/);
  content = data;
  acl = 'public-read';
  await assert.rejects(copyVerified(client, '/not-used', object), /REMOTE_OBJECT_NOT_PRIVATE/);
  assert.equal(puts, 0);
});
