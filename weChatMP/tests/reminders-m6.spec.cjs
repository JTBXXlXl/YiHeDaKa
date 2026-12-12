const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  defaultPersonalRule,
  deliveryStatusLabel,
  reminderCopy,
  validatePersonalRule,
  weekdaysLabel,
} = require('../.test-build/services/reminders.js');

describe('M6-FE-01 personal reminder helpers', () => {
  it('defaults and validates personal rules', () => {
    const rule = defaultPersonalRule('a1', 'Asia/Shanghai');
    assert.equal(rule.remindTime, '20:00');
    assert.equal(rule.skipWhenCompleted, true);
    assert.equal(validatePersonalRule(rule), '');
    assert.match(validatePersonalRule({ ...rule, remindTime: '25:00' }), /时刻/);
    assert.equal(weekdaysLabel([]), '每天');
    assert.equal(weekdaysLabel([1, 3, 5]), '周一三五');
  });

  it('keeps coexistence and no-infinite copy', () => {
    assert.match(reminderCopy.personalHelp, /不等于无限推送/);
    assert.match(reminderCopy.coexistHelp, /个人设置优先/);
    assert.match(reminderCopy.optOutHelp, /不影响你自设的个人打卡提醒/);
    assert.equal(
      deliveryStatusLabel({
        activityId: 'a1',
        purpose: 'PERSONAL_REMINDER',
        businessDate: '2026-11-19',
        status: 'SKIPPED',
        skipReason: 'COMPLETED',
      }),
      '2026-11-19 · 个人 · 已跳过（COMPLETED）',
    );
  });
});
