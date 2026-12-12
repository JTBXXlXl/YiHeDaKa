const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  canViewMemberCheckins,
  filterMemberDetailFiles,
  memberAudioBadge,
  memberCheckinCopy,
  normalizeMemberAudios,
} = require('../.test-build/services/group-member-checkins.js');

describe('M11-FE-01 member checkin helpers', () => {
  it('gates OWNER/ADMIN and dissolves', () => {
    assert.equal(canViewMemberCheckins({ myRole: 'OWNER', status: 'ACTIVE' }), true);
    assert.equal(canViewMemberCheckins({ myRole: 'ADMIN', status: 'ACTIVE' }), true);
    assert.equal(canViewMemberCheckins({ myRole: 'MEMBER', status: 'ACTIVE' }), false);
    assert.equal(canViewMemberCheckins({ myRole: 'OWNER', status: 'DISSOLVED' }), false);
    assert.match(memberCheckinCopy.subtitle, /本圈/);
    assert.match(memberCheckinCopy.noAudio, /无有效录音/);
  });

  it('filters AUDIO rows from detail files', () => {
    const files = filterMemberDetailFiles([
      { id: '1', category: 'IMAGE' },
      { id: '2', category: 'AUDIO' },
      { id: '3', category: 'audio' },
      { id: '4', category: 'DOCUMENT' },
    ]);
    assert.deepEqual(
      files.map((item) => item.id),
      ['1', '4'],
    );
  });

  it('builds audio badge and normalizes audios', () => {
    assert.equal(memberAudioBadge({ audioAvailable: false, totalAudioDurationMs: 0, recordingCount: 0 }), '');
    assert.match(
      memberAudioBadge({ audioAvailable: true, totalAudioDurationMs: 4500, recordingCount: 1 }),
      /录音/,
    );
    assert.match(
      memberAudioBadge({ audioAvailable: true, totalAudioDurationMs: 9000, recordingCount: 2 }),
      /录音×2/,
    );
    assert.deepEqual(
      normalizeMemberAudios([
        { fileId: 'a', durationMs: 3200, canPlay: true },
        { fileId: '', durationMs: 1, canPlay: true },
        null,
      ]),
      [{ fileId: 'a', durationMs: 3200, canPlay: true }],
    );
  });
});
