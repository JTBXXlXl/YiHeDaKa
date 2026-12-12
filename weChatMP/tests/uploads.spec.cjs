const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const calls = [];
global.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  getStorageSync: () => '',
  setStorageSync: () => undefined,
  removeStorageSync: () => undefined,
  request: (input) => {
    calls.push(input);
    input.success({
      statusCode: 200,
      header: {},
      data: {
        code: 'OK',
        message: 'success',
        data: input.url.includes('/assemble')
          ? { success: true }
          : {
              id: 'session-1',
              status: 'PENDING',
              objectKey: 'uploads/u/a/s.mp4',
              expiresAt: new Date(Date.now() + 600000).toISOString(),
              grant: {
                mode: 'local',
                bucket: 'local-private',
                region: 'local',
                objectKey: 'uploads/u/a/s.mp4',
                expiresAt: new Date(Date.now() + 600000).toISOString(),
                uploadUrl: '/api/v1/uploads/local/session-1',
                multipart: true,
                partSizeBytes: 5 * 1024 * 1024,
                partCount: 2,
              },
            },
      },
    });
  },
};

const {
  attachmentsReady,
  classifyAudioBytes,
  classifyUploadFile,
  expectedPartCount,
  formatBytes,
  isValidUploadFileName,
  uploadService,
  validateAttachmentSelection,
} = require('../.test-build/services/uploads.js');
const { sha1Hex, hmacSha1Hex } = require('../.test-build/utils/sha1.js');

describe('upload attachment helpers', () => {
  it('sniffs WeChat aac recordings that are actually m4a or webm containers', () => {
    const ftyp = Buffer.alloc(16);
    ftyp.writeUInt32BE(16, 0);
    ftyp.write('ftyp', 4, 'ascii');
    ftyp.write('M4A ', 8, 'ascii');
    assert.deepEqual(classifyAudioBytes(ftyp, 'wxfile://tmp_rec.aac'), {
      originalName: 'tmp_rec.m4a',
      mimeType: 'audio/mp4',
    });
    const adts = Buffer.from([0xff, 0xf1, 0x50, 0x80, 0x01, 0xff, 0xfc]);
    assert.deepEqual(classifyAudioBytes(adts, 'wxfile://tmp_rec'), {
      originalName: 'tmp_rec.aac',
      mimeType: 'audio/aac',
    });
    const webm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81]);
    assert.deepEqual(
      classifyAudioBytes(webm, 'wxfile://tmp.durationTime=16605.aac'),
      {
        originalName: 'tmp.webm',
        mimeType: 'audio/webm',
      },
    );
  });

  it('classifies image, document and video types by extension', () => {
    assert.deepEqual(classifyUploadFile('note.PNG'), { category: 'IMAGE', mimeType: 'image/png' });
    assert.deepEqual(classifyUploadFile('shot.heic'), { category: 'IMAGE', mimeType: 'image/heic' });
    assert.deepEqual(classifyUploadFile('report.pdf'), { category: 'DOCUMENT', mimeType: 'application/pdf' });
    assert.deepEqual(classifyUploadFile('clip.mp4'), { category: 'VIDEO', mimeType: 'video/mp4' });
    assert.deepEqual(classifyUploadFile('clip.mov'), { category: 'VIDEO', mimeType: 'video/quicktime' });
    assert.deepEqual(classifyUploadFile('song.mp3'), { category: 'AUDIO', mimeType: 'audio/mpeg' });
    assert.deepEqual(classifyUploadFile('read.m4a'), { category: 'AUDIO', mimeType: 'audio/mp4' });
    assert.deepEqual(classifyUploadFile('read.aac'), { category: 'AUDIO', mimeType: 'audio/aac' });
    assert.equal(classifyUploadFile('song.wav'), null);
    assert.equal(isValidUploadFileName('a/b.pdf'), false);
  });

  it('builds chooseMessageFile extensions and normalizes audio MIME', () => {
    const {
      buildChooseMessageExtensions,
      normalizeUploadMimeType,
      isSupportedAudioMime,
      classifyAudioPath,
      needsImageFormatConversion,
      sniffImageMime,
    } = require('../.test-build/services/uploads.js');
    const exts = buildChooseMessageExtensions(['pdf', 'docx']);
    assert.ok(exts.includes('pdf') && exts.includes('.pdf'));
    assert.ok(exts.includes('PDF') && exts.includes('.PDF'));
    assert.equal(normalizeUploadMimeType('audio/webm;codecs=opus'), 'audio/webm');
    assert.equal(isSupportedAudioMime('audio/webm;codecs=opus'), true);
    assert.deepEqual(classifyAudioPath('rec.tmp', 'audio/webm;codecs=opus'), {
      originalName: 'rec.webm',
      mimeType: 'audio/webm',
    });
    assert.equal(needsImageFormatConversion('a.heic', 'image/heic'), true);
    assert.equal(needsImageFormatConversion('a.jpg', 'image/jpeg'), false);
    assert.equal(needsImageFormatConversion('a.png', 'image/png'), false);
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    assert.equal(sniffImageMime(jpeg), 'image/jpeg');
  });

  it('validates count, video duration and total size before enqueue', () => {
    assert.equal(
      validateAttachmentSelection({
        next: { category: 'IMAGE', sizeBytes: 1024, originalName: 'a.jpg' },
        existing: [
          { category: 'IMAGE', sizeBytes: 1024, status: 'uploaded' },
          { category: 'IMAGE', sizeBytes: 1024, status: 'uploaded' },
        ],
        limits: {
          maxImageCount: 2,
          maxFileCount: 5,
          maxVideoCount: 1,
          maxImageBytes: 10 * 1024 * 1024,
          maxFileBytes: 50 * 1024 * 1024,
          maxVideoBytes: 100 * 1024 * 1024,
          maxTotalBytes: 100 * 1024 * 1024,
          maxVideoDurationSec: 300,
        },
      }),
      '图片最多 2 张',
    );
    assert.match(
      validateAttachmentSelection({
        next: { category: 'VIDEO', sizeBytes: 1024, originalName: 'a.mp4', durationSec: 301 },
        existing: [],
      }),
      /视频时长/,
    );
    assert.match(
      validateAttachmentSelection({
        next: { category: 'VIDEO', sizeBytes: 1024, originalName: 'b.mp4', durationSec: 10 },
        existing: [{ category: 'VIDEO', sizeBytes: 2048, status: 'uploaded' }],
      }),
      /视频最多/,
    );
    assert.match(
      validateAttachmentSelection({
        next: { category: 'AUDIO', sizeBytes: 1024, originalName: 'a.aac', durationSec: 10 },
        existing: [{ category: 'AUDIO', sizeBytes: 2048, status: 'uploaded' }],
      }),
      /录音最多/,
    );
    assert.equal(expectedPartCount(10 * 1024 * 1024), 2);
  });

  it('blocks submit while attachments are incomplete', () => {
    assert.equal(attachmentsReady([]), true);
    assert.equal(attachmentsReady([{ status: 'uploaded' }, { status: 'uploaded' }]), true);
    assert.equal(attachmentsReady([{ status: 'uploaded' }, { status: 'uploading' }]), false);
    assert.equal(attachmentsReady([{ status: 'failed' }]), false);
    assert.equal(formatBytes(2048).includes('KB'), true);
  });

  it('creates upload sessions and assembles local video parts', async () => {
    calls.length = 0;
    await uploadService.createSession({
      activityId: '11111111-1111-4111-8111-111111111111',
      batchId: '22222222-2222-4222-8222-222222222222',
      category: 'VIDEO',
      originalName: 'a.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 12,
    }, 'video-upload-abcdef12');
    assert.ok(calls[0].url.endsWith('/uploads/sessions'));
    assert.equal(calls[0].header['Idempotency-Key'], 'video-upload-abcdef12');
    assert.equal(calls[0].data.category, 'VIDEO');
    assert.equal(calls[0].data.activityId, '11111111-1111-4111-8111-111111111111');

    calls.length = 0;
    await uploadService.createSession({
      batchId: '33333333-3333-4333-8333-333333333333',
      category: 'DOCUMENT',
      originalName: 'book.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 2048,
    }, 'book-upload-abcdef12');
    assert.equal(calls[0].data.category, 'DOCUMENT');
    assert.equal(calls[0].data.activityId, undefined);

    calls.length = 0;
    await uploadService.assembleLocalVideo('session-1');
    assert.ok(calls[0].url.endsWith('/uploads/local/session-1/assemble'));
    assert.equal(calls[0].method, 'POST');
  });

  it('computes stable sha1 and hmac for cos auth helper', () => {
    assert.equal(sha1Hex('abc'), 'a9993e364706816aba3e25717850c26c9cd0d89d');
    assert.equal(hmacSha1Hex('key', 'The quick brown fox jumps over the lazy dog'), 'de7c9b85b8b78aa6bc8a7a36f70a90701c9db4d9');
  });
});
