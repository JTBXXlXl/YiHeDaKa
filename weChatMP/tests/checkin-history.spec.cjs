const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  changeTypeLabel,
  formatHistoryTime,
  hasPreciseHistoryLocation,
  historyAudioBadge,
  historyBookLabel,
  isAccessExpired,
  mapAudioPlayError,
  nonAudioFiles,
  statusLabel,
} = require('../.test-build/services/checkin-history.js');
const { AppError } = require('../.test-build/services/http.js');

describe('M4-FE-03 checkin history helpers', () => {
  it('labels status and change types for display', () => {
    assert.equal(statusLabel('VALID'), '有效');
    assert.equal(statusLabel('DELETED'), '已删除');
    assert.equal(changeTypeLabel('EDIT'), '编辑');
    assert.equal(changeTypeLabel('RESTORE'), '恢复');
  });

  it('detects precise location payloads without inventing coordinates', () => {
    assert.equal(
      hasPreciseHistoryLocation({
        name: '图书馆',
        source: 'CHOOSE_LOCATION',
        capturedAt: '2026-11-16T08:00:00.000Z',
      }),
      false,
    );
    assert.equal(
      hasPreciseHistoryLocation({
        name: '图书馆',
        source: 'CHOOSE_LOCATION',
        capturedAt: '2026-11-16T08:00:00.000Z',
        latitude: 23.1,
        longitude: 113.2,
      }),
      true,
    );
  });

  it('formats submitted timestamps for day cards', () => {
    const label = formatHistoryTime('2026-11-16T08:05:00+08:00');
    assert.match(label, /11\/16/);
    assert.equal(formatHistoryTime(null), '—');
  });
});

describe('M9-FE-03 history audio helpers', () => {
  it('formats book and audio badges without inventing audio for legacy records', () => {
    assert.equal(historyBookLabel(null), '');
    assert.equal(historyBookLabel('三体'), '《三体》');
    assert.equal(historyAudioBadge(null), '');
    assert.equal(
      historyAudioBadge({ fileId: 'f1', durationMs: 65000, canPlay: true }),
      '录音 1:05',
    );
  });

  it('filters AUDIO out of attachment lists and maps play denial without leaking', () => {
    const files = nonAudioFiles([
      { id: '1', originalName: 'a.jpg', mimeType: 'image/jpeg', sizeBytes: 1, category: 'IMAGE', status: 'BOUND' },
      { id: '2', originalName: 'r.aac', mimeType: 'audio/aac', sizeBytes: 2, category: 'AUDIO', status: 'BOUND' },
    ]);
    assert.equal(files.length, 1);
    assert.equal(files[0].category, 'IMAGE');
    assert.equal(mapAudioPlayError(new AppError('gone', 'RESOURCE_NOT_FOUND')), '暂无权播放或资源不可用');
    assert.equal(isAccessExpired(new Date(Date.now() - 1000).toISOString()), true);
    assert.equal(isAccessExpired(new Date(Date.now() + 60_000).toISOString()), false);
  });
});
