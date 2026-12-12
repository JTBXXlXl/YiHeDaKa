const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  classifyAudioBytes,
  classifyAudioPath,
} = require('../.test-build/services/uploads.js');
const {
  putReadingAudioHandoff,
  takeReadingAudioHandoff,
  clearReadingAudioHandoff,
} = require('../.test-build/feature-pages/shared/reading-audio-handoff.js');

describe('reading audio helpers', () => {
  it('classifies path fallback and magic headers for m4a/webm/aac', () => {
    assert.deepEqual(classifyAudioPath('a/b/c.aac'), {
      originalName: 'c.aac',
      mimeType: 'audio/aac',
    });

    const ftyp = Buffer.alloc(16);
    ftyp.writeUInt32BE(16, 0);
    ftyp.write('ftyp', 4, 'ascii');
    assert.equal(classifyAudioBytes(ftyp, 'rec.aac').mimeType, 'audio/mp4');

    const webm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x00, 0x00, 0x00, 0x00]);
    assert.deepEqual(classifyAudioBytes(webm, 'x.durationTime=3000.aac'), {
      originalName: 'x.webm',
      mimeType: 'audio/webm',
    });
  });

  it('hands off reading audio once for matching book and activity', () => {
    clearReadingAudioHandoff();
    putReadingAudioHandoff({
      bookId: 'book-1',
      activityId: 'act-1',
      tempPath: 'wxfile://tmp.aac',
      durationMs: 4000,
    });
    assert.equal(takeReadingAudioHandoff('book-2', 'act-1'), null);
    putReadingAudioHandoff({
      bookId: 'book-1',
      activityId: 'act-1',
      tempPath: 'wxfile://tmp.aac',
      durationMs: 4000,
    });
    const hit = takeReadingAudioHandoff('book-1', 'act-1');
    assert.equal(hit?.tempPath, 'wxfile://tmp.aac');
    assert.equal(takeReadingAudioHandoff('book-1', 'act-1'), null);
  });
});
