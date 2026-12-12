const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  SUPPORT_TOPICS,
  buildSessionFrom,
  sanitizeSupportContext,
  sessionFromContainsSensitive,
  supportContextPreviewRows,
} = require('../.test-build/services/customer-service.js');

describe('M7-FE-03 customer service context', () => {
  it('keeps six support topics aligned with feedback categories', () => {
    assert.equal(SUPPORT_TOPICS.length, 6);
    assert.deepEqual(
      SUPPORT_TOPICS.map((row) => row.value),
      ['BUG', 'ACCOUNT', 'CHECKIN_UPLOAD', 'REMINDER_NOTIFY', 'PRIVACY_SAFETY', 'OTHER'],
    );
  });

  it('builds compact session-from without sensitive keys', () => {
    const ctx = sanitizeSupportContext({
      topic: 'BUG',
      path: '/pages/help/index',
      activityId: 'act-1',
      groupId: '',
      requestId: 'req_abc',
      env: 'development',
      sdk: '3.5.0',
      phone: '13800138000',
      content: '打卡正文不应出现',
      latitude: 31.2,
    });
    const sessionFrom = buildSessionFrom(ctx);
    assert.match(sessionFrom, /"t":"BUG"/);
    assert.doesNotMatch(sessionFrom, /"p":|\/pages\/help\/index/);
    assert.match(sessionFrom, /"a":"act-1"/);
    assert.match(sessionFrom, /"r":"req_abc"/);
    assert.equal(sessionFromContainsSensitive(sessionFrom), false);
    assert.doesNotMatch(sessionFrom, /phone|content|latitude|13800138000|打卡正文/i);
    const rows = supportContextPreviewRows(ctx);
    assert.ok(rows.some((row) => row.key === 'requestId' && row.value === 'req_abc'));
  });
});
