const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const compressCalls = [];
const videoCalls = [];

beforeEach(() => {
  compressCalls.length = 0;
  videoCalls.length = 0;
  global.wx = {
    getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
    getFileSystemManager: () => ({
      getFileInfo: ({ filePath, success }) => {
        let size = 900 * 1024;
        if (/small/.test(filePath)) size = 50 * 1024;
        else if (/big-video/.test(filePath) && !/\.out\.mp4$/.test(filePath)) size = 8 * 1024 * 1024;
        else if (/\.out\.jpg$/.test(filePath)) size = 280 * 1024;
        else if (/\.out\.mp4$/.test(filePath)) size = 1200 * 1024;
        success({ size });
      },
      readFile: ({ success }) => success({ data: new ArrayBuffer(0) }),
    }),
    compressImage: (options) => {
      compressCalls.push(options);
      options.success({ tempFilePath: `${options.src}.out.jpg` });
    },
    compressVideo: (options) => {
      videoCalls.push(options);
      options.success({ tempFilePath: `${options.src}.out.mp4`, size: 1200 });
    },
  };
});

const {
  compressForUpload,
  inferCompressCategory,
  resolveImageProfile,
  shouldPassThroughFile,
  shouldSkipImageCompress,
} = require('../.test-build/utils/media-compress.js');

describe('media-compress helpers', () => {
  it('resolves scene image quality profiles', () => {
    assert.equal(resolveImageProfile('avatar').quality, 70);
    assert.equal(resolveImageProfile('bookCover').quality, 80);
    assert.equal(resolveImageProfile('feed').quality, 70);
  });

  it('skips tiny images', () => {
    assert.equal(shouldSkipImageCompress(80 * 1024, 'avatar'), true);
    assert.equal(shouldSkipImageCompress(500 * 1024, 'avatar'), false);
  });

  it('passes through documents and audio by extension/category', () => {
    assert.equal(shouldPassThroughFile('a.pdf', 'DOCUMENT'), true);
    assert.equal(shouldPassThroughFile('a.zip', 'ARCHIVE'), true);
    assert.equal(shouldPassThroughFile('a.m4a', 'AUDIO'), true);
    assert.equal(shouldPassThroughFile('a.png', 'IMAGE'), false);
  });

  it('infers category from name hint', () => {
    assert.equal(inferCompressCategory({ path: 'x', sizeBytes: 1, nameHint: 'photo.PNG' }), 'IMAGE');
    assert.equal(inferCompressCategory({ path: 'x', sizeBytes: 1, nameHint: 'clip.mp4' }), 'VIDEO');
  });
});

describe('compressForUpload', () => {
  it('compresses feed images and reports smaller size', async () => {
    const result = await compressForUpload({
      path: 'wxfile://tmp/big-photo.png',
      sizeBytes: 900 * 1024,
      nameHint: 'big-photo.png',
      category: 'IMAGE',
      scene: 'feed',
    });
    assert.equal(compressCalls.length, 1);
    assert.equal(compressCalls[0].quality, 70);
    assert.equal(result.compressed, true);
    assert.equal(result.path.endsWith('.out.jpg'), true);
    assert.ok(result.sizeBytes < 900 * 1024);
    assert.match(result.nameHint || '', /\.jpg$/i);
  });

  it('skips compression for already-small avatar images', async () => {
    const result = await compressForUpload({
      path: 'wxfile://tmp/small-avatar.jpg',
      sizeBytes: 50 * 1024,
      nameHint: 'small-avatar.jpg',
      category: 'IMAGE',
      scene: 'avatar',
    });
    assert.equal(compressCalls.length, 0);
    assert.equal(result.compressed, false);
    assert.equal(result.reason, 'image-small-skip');
  });

  it('compresses videos with feed profile', async () => {
    const result = await compressForUpload({
      path: 'wxfile://tmp/big-video.mp4',
      sizeBytes: 8 * 1024 * 1024,
      nameHint: 'big-video.mp4',
      category: 'VIDEO',
      scene: 'feed',
    });
    assert.equal(videoCalls.length, 1);
    assert.equal(videoCalls[0].bitrate, 1400);
    assert.equal(result.compressed, true);
    assert.equal(result.sizeBytes, 1200 * 1024);
  });

  it('passes through documents without calling compress APIs', async () => {
    const result = await compressForUpload({
      path: 'wxfile://tmp/note.pdf',
      sizeBytes: 2 * 1024 * 1024,
      nameHint: 'note.pdf',
      category: 'DOCUMENT',
      scene: 'document',
    });
    assert.equal(compressCalls.length, 0);
    assert.equal(videoCalls.length, 0);
    assert.equal(result.compressed, false);
    assert.equal(result.reason, 'document-passthrough');
  });

  it('falls back to original when compressImage fails', async () => {
    global.wx.compressImage = (options) => options.fail({ errMsg: 'fail' });
    const result = await compressForUpload({
      path: 'wxfile://tmp/photo.jpg',
      sizeBytes: 900 * 1024,
      nameHint: 'photo.jpg',
      category: 'IMAGE',
      scene: 'cover',
    });
    assert.equal(result.compressed, false);
    assert.equal(result.path, 'wxfile://tmp/photo.jpg');
    assert.equal(result.reason, 'image-compress-failed');
  });

  it('converts heic/webp to jpeg even when file is small', async () => {
    const result = await compressForUpload({
      path: 'wxfile://tmp/small-shot.heic',
      sizeBytes: 40 * 1024,
      nameHint: 'small-shot.heic',
      mimeType: 'image/heic',
      category: 'IMAGE',
      scene: 'feed',
    });
    assert.equal(compressCalls.length, 1);
    assert.equal(result.compressed, true);
    assert.equal(result.mimeType, 'image/jpeg');
    assert.match(result.nameHint || '', /\.jpg$/i);
    assert.equal(result.reason, 'image-format-converted');
  });
});
