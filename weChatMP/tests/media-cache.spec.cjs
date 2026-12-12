const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const storage = new Map();
const disk = new Map();
let failCopy = false;
const fs = {
  access: ({ path, success, fail }) => disk.has(path) ? success({}) : fail({}),
  getFileInfo: ({ filePath, success, fail }) => disk.has(filePath) ? success({ size: disk.get(filePath) }) : fail({}),
  copyFile: ({ srcPath, destPath, success, fail }) => {
    if (failCopy) return fail({});
    disk.set(destPath, disk.get(srcPath));
    success({});
  },
  unlink: ({ filePath }) => disk.delete(filePath),
};
global.wx = {
  env: { USER_DATA_PATH: '/user' },
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  getStorageSync: (key) => storage.get(key) || '',
  setStorageSync: (key, value) => storage.set(key, JSON.parse(JSON.stringify(value))),
  removeStorageSync: (key) => storage.delete(key),
  getFileSystemManager: () => fs,
};
const cachePath = require.resolve('../.test-build/utils/media-cache.js');
let cache = require(cachePath);
const { authStore } = require('../.test-build/stores/auth.js');
const { fileService } = require('../.test-build/services/files.js');
const media = require('../.test-build/services/profile-media.js');
let downloads, accessCalls;
const source = 'wxfile://tmp/image.jpg';

beforeEach(() => {
  cache.clearMediaCache();
  storage.clear(); disk.clear(); failCopy = false;
  disk.set(source, 1024);
  downloads = 0; accessCalls = 0;
  authStore.setState({ user: { id: 'u1' }, accessToken: 'token', isAuthenticated: true });
  fileService.access = async () => {
    accessCalls++;
    return { url: `/api/v1/files/local/id?token=signature-${accessCalls}` };
  };
  wx.downloadFile = ({ success }) => { downloads++; success({ statusCode: 200, tempFilePath: source }); };
});

describe('persistent media cache', () => {
  it('reuses saved bytes after a module restart and re-downloads missing files', async () => {
    let calls = 0;
    const load = async () => { calls++; return source; };
    const first = await cache.cachedMedia('u1', 'image', load);
    assert.match(first, /^\/user\/easyhe-image-/);
    delete require.cache[cachePath];
    const restarted = require(cachePath);
    assert.equal(await restarted.cachedMedia('u1', 'image', load), first);
    assert.equal(calls, 1);
    disk.delete(first);
    await restarted.cachedMedia('u1', 'image', load);
    assert.equal(calls, 2);
    restarted.clearMediaCache();
  });

  it('merges concurrent downloads and isolates accounts', async () => {
    let calls = 0;
    const load = async () => { calls++; return source; };
    const [a, b] = await Promise.all([cache.cachedMedia('u1', 'x', load), cache.cachedMedia('u1', 'x', load)]);
    assert.equal(a, b); assert.equal(calls, 1);
    assert.notEqual(await cache.cachedMedia('u2', 'x', load), a);
    assert.equal(calls, 2);
  });

  it('does not restore private images when logout happens during download', async () => {
    let finish;
    const task = cache.cachedMedia('u1', 'x', () => new Promise((resolve) => { finish = resolve; }));
    cache.clearMediaCache(); finish(source);
    assert.equal(await task, '');
    assert.equal(storage.get('easyhe.media-cache.v1').length, 0);
  });

  it('keeps the temporary image usable when saving fails', async () => {
    failCopy = true;
    assert.equal(await cache.cachedMedia('u1', 'x', async () => source), source);
    assert.equal(storage.get('easyhe.media-cache.v1').length, 0);
  });

  it('cleans up request fallback files after saving and after logout during download', async () => {
    const transfer = '/user/easyhe-image-transfer-123.jpg';
    disk.set(transfer, 1024);
    const saved = await cache.cachedMedia('u1', 'x', async () => transfer);
    assert.equal(disk.has(transfer), false);
    assert.equal(disk.has(saved), true);
    let finish;
    const task = cache.cachedMedia('u1', 'y', () => new Promise((resolve) => { finish = resolve; }));
    cache.clearMediaCache();
    disk.set(transfer, 1024); finish(transfer);
    assert.equal(await task, '');
    assert.equal(disk.has(transfer), false);
  });

  it('enforces the byte budget during concurrent writes', async () => {
    disk.set(source, 8 * 1024 * 1024);
    await Promise.all(['a', 'b', 'c', 'd'].map((id) => cache.cachedMedia('u1', id, async () => source)));
    const saved = storage.get('easyhe.media-cache.v1');
    assert.equal(saved.length, 2);
    assert.ok(saved.reduce((total, item) => total + item.size, 0) <= 20 * 1024 * 1024);
    assert.equal([...disk.keys()].filter((p) => p.startsWith('/user/easyhe-image-')).length, 2);
  });

  it('expires images unused for seven days', async () => {
    const first = await cache.cachedMedia('u1', 'x', async () => source);
    const now = Date.now;
    Date.now = () => now() + 8 * 24 * 3600 * 1000;
    try {
      const next = await cache.cachedMedia('u1', 'x', async () => source);
      assert.notEqual(next, first); assert.equal(disk.has(first), false);
    } finally { Date.now = now; }
  });
});

describe('profile image access', () => {
  it('does not request protected preview links for guests', async () => {
    authStore.clearSession();
    assert.equal(await media.resolvePreviewUrl('f1'), media.COVER_PLACEHOLDER);
    assert.equal(accessCalls, 0);
  });
  it('reuses file-ID cache for changing local signed URLs', async () => {
    const id = '379d05f9-013f-45c2-981c-2ca22a639f0c';
    const first = await media.resolveRemoteMediaSrc(`/api/v1/files/local/${id}?token=one`);
    assert.equal(await media.resolveRemoteMediaSrc(`/api/v1/files/local/${id}?token=two`), first);
    assert.equal(downloads, 1); assert.equal(accessCalls, 2);
  });

  it('retains HTTPS storage fallback on a download transport failure', async () => {
    fileService.access = async () => ({ url: 'https://cos.example/image.jpg?sign=x' });
    wx.downloadFile = ({ header, fail }) => {
      assert.equal(header.Authorization, undefined);
      fail({ errMsg: 'downloadFile:fail' });
    };
    assert.equal(await media.resolvePreviewUrl('f1'), 'https://cos.example/image.jpg?sign=x');
  });

  it('re-authorizes cache hits while merging duplicate preview requests', async () => {
    const [first, duplicate] = await Promise.all([media.resolvePreviewUrl('f1'), media.resolvePreviewUrl('f1')]);
    assert.equal(first, duplicate); assert.equal(accessCalls, 1); assert.equal(downloads, 1);
    assert.equal(await media.resolvePreviewUrl('f1'), first);
    assert.equal(accessCalls, 2); assert.equal(downloads, 1);
    fileService.access = async () => { throw new Error('permission revoked'); };
    assert.equal(await media.resolvePreviewUrl('f1'), media.COVER_PLACEHOLDER);
  });

  it('does not retry a 404 or leak the login token to signed storage URLs', async () => {
    wx.downloadFile = ({ header, success }) => {
      downloads++; assert.equal(header.Authorization, undefined);
      success({ statusCode: 404 });
    };
    wx.request = () => { throw new Error('must not fallback on 404'); };
    assert.equal(await media.resolvePreviewUrl('f1'), media.COVER_PLACEHOLDER);
    assert.equal(downloads, 1);
  });

  it('clears cached files on logout and ignores an outstanding access grant', async () => {
    const saved = await media.resolvePreviewUrl('f1');
    let finish;
    fileService.access = () => new Promise((resolve) => { finish = resolve; });
    const task = media.resolvePreviewUrl('f2');
    authStore.clearSession();
    assert.equal(disk.has(saved), false);
    finish({ url: '/api/v1/files/local/id?token=old' });
    assert.equal(await task, media.COVER_PLACEHOLDER);
    assert.equal(downloads, 1);
  });
});
