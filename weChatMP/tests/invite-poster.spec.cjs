const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

global.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  getStorageSync: () => '',
  setStorageSync: () => undefined,
  removeStorageSync: () => undefined,
  getSetting: () => undefined,
  authorize: () => undefined,
  openSetting: () => undefined,
  showModal: () => undefined,
  saveImageToPhotosAlbum: () => undefined,
};

const {
  classifyAlbumSaveError,
  formatPosterExpiry,
  isInviteAssetExpired,
  wrapPosterText,
} = require('../.test-build/utils/invite-poster.js');

describe('invite poster helpers', () => {
  it('detects expired short-lived assets', () => {
    assert.equal(isInviteAssetExpired(new Date(Date.now() - 1000).toISOString()), true);
    assert.equal(isInviteAssetExpired(new Date(Date.now() + 60_000).toISOString()), false);
    assert.equal(isInviteAssetExpired(''), true);
  });

  it('classifies album auth, asset expiry and storage failures', () => {
    assert.equal(classifyAlbumSaveError({ errMsg: 'saveImageToPhotosAlbum:fail auth deny' }).code, 'ALBUM_AUTH_DENIED');
    assert.equal(classifyAlbumSaveError(new Error('temp file not exist')).code, 'POSTER_ASSET_INVALID');
    assert.equal(classifyAlbumSaveError('disk space full').code, 'DEVICE_STORAGE');
    assert.equal(classifyAlbumSaveError('unknown boom').code, 'ALBUM_SAVE_FAILED');
  });

  it('wraps long titles with ellipsis within max lines', () => {
    const measure = (text) => text.length * 10;
    const lines = wrapPosterText(measure, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 50, 2);
    assert.equal(lines.length, 2);
    assert.ok(lines[1].endsWith('…'));
  });

  it('formats expiry text for poster footer', () => {
    const text = formatPosterExpiry('2026-11-16T09:05:00.000Z');
    assert.match(text, /有效期至/);
  });
});
