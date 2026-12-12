const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  canNudgeActivity,
  candidateDisplayName,
  nudgeCopy,
  nudgeDetailStatusLabel,
  nudgeReasonLabel,
} = require('../.test-build/services/nudges.js');

describe('M6-FE-02 nudge helpers', () => {
  it('gates nudge to published checkin owner only', () => {
    assert.equal(
      canNudgeActivity({ ownerId: 'u1', type: 'CHECKIN', status: 'PUBLISHED' }, 'u1'),
      true,
    );
    assert.equal(
      canNudgeActivity({ ownerId: 'u1', type: 'CHECKIN', status: 'PUBLISHED' }, 'u2'),
      false,
    );
    assert.equal(
      canNudgeActivity({ ownerId: 'u1', type: 'CHECKIN', status: 'ENDED' }, 'u1'),
      false,
    );
    assert.equal(
      canNudgeActivity({ ownerId: 'u1', type: 'SIGNIN', status: 'PUBLISHED' }, 'u1'),
      false,
    );
  });

  it('maps skip reasons and keeps finite-copy', () => {
    assert.equal(nudgeReasonLabel('NO_SUBSCRIPTION'), nudgeCopy.noSub);
    assert.equal(nudgeReasonLabel('DAILY_LIMIT'), nudgeCopy.rateLimited);
    assert.equal(nudgeReasonLabel('INTERVAL'), nudgeCopy.rateLimited);
    assert.equal(nudgeDetailStatusLabel('SENT'), '已发送');
    assert.equal(nudgeDetailStatusLabel('SKIPPED'), '已跳过');
    assert.match(nudgeCopy.entryDesc, /最多 2 次/);
    assert.match(nudgeCopy.help, /不保证微信一定送达/);
    assert.equal(candidateDisplayName({ nickname: '小禾', userId: 'abc' }), '小禾');
    assert.match(candidateDisplayName({ nickname: null, userId: 'abcdef12' }), /成员 abcdef/);
  });
});
