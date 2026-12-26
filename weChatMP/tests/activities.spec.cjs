const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  DEFAULT_READING_AUDIO,
  activityListQuery,
  countEnabledContentTypes,
  defaultRules,
  formatRuleVersionHint,
  formatTargetProgressLabel,
  validateActivity,
  validateTargetCheckinDays,
  allowedTransitions,
} = require('../.test-build/services/activities.js');

describe('activity rules and capabilities', () => {
  const base = {
    type: 'CHECKIN',
    title: '每日阅读',
    timezone: 'Asia/Shanghai',
    targetCheckinDays: 7,
    startAt: '2026-11-14T09:00:00+08:00',
    endAt: '2026-11-20T18:00:00+08:00',
    rules: defaultRules('CHECKIN'),
  };
  it('accepts checkin rules and rejects signin as unsupported', () => {
    assert.equal(validateActivity(base), '');
    assert.match(validateActivity({ ...base, type: 'SIGNIN', rules: defaultRules('SIGNIN') }), /不再支持签到/);
    assert.match(validateActivity({ ...base, rules: { ...base.rules, contentRule: defaultRules('SIGNIN').contentRule } }), /至少启用/);
  });
  it('accepts reading audio contentRule and counts audio as enabled type', () => {
    const withAudio = {
      ...base,
      rules: {
        ...base.rules,
        contentRule: {
          text: { enabled: true, required: false, maxLength: 5000 },
          image: { enabled: false, required: false, maxCount: 9 },
          file: { enabled: false, required: false, maxCount: 5 },
          audio: { ...DEFAULT_READING_AUDIO },
          minimumContentTypes: 1,
        },
      },
    };
    assert.equal(countEnabledContentTypes(withAudio.rules.contentRule), 2);
    assert.equal(validateActivity(withAudio), '');
    assert.match(
      validateActivity({
        ...withAudio,
        rules: {
          ...withAudio.rules,
          contentRule: {
            ...withAudio.rules.contentRule,
            audio: { ...DEFAULT_READING_AUDIO, enabled: false, required: true },
          },
        },
      }),
      /录音必填/,
    );
    assert.match(
      validateActivity({
        ...base,
        type: 'SIGNIN',
        rules: {
          ...defaultRules('SIGNIN'),
          contentRule: {
            ...defaultRules('SIGNIN').contentRule,
            audio: { ...DEFAULT_READING_AUDIO },
          },
        },
      }),
      /不再支持签到/,
    );
  });
  it('rejects invalid dates, frequency and daily limits', () => {
    assert.match(validateActivity({ ...base, endAt: '2026-11-13T09:00:00+08:00' }), /结束时间/);
    assert.match(validateActivity({ ...base, rules: { ...base.rules, frequencyType: 'WEEKLY', weekdays: [8] } }), /星期/);
    assert.match(validateActivity({ ...base, rules: { ...base.rules, dailySubmissionLimit: 11 } }), /1–10/);
    assert.match(validateActivity({ ...base, rules: { ...base.rules, frequencyType: 'CUSTOM' } }), /自定义频率需要日期/);
    assert.equal(
      validateActivity({
        ...base,
        targetCheckinDays: 1,
        rules: { ...base.rules, frequencyType: 'CUSTOM', customDates: ['2026-11-16'] },
      }),
      '',
    );
    assert.equal(validateActivity({ ...base, timezone: undefined }), '');
    assert.equal(validateActivity({ ...base, timezone: 'Asia/Shanghai' }), '');
  });
  it('uses server capabilities and status for transitions', () => {
    const activity = { id: 'a1', type: 'CHECKIN', title: '每日阅读', status: 'DRAFT', capabilities: { canManage: true, canSubmit: false, canInvite: false, canViewProgress: false } };
    assert.deepEqual(allowedTransitions(activity), ['publish']);
    assert.deepEqual(allowedTransitions({ ...activity, status: 'PUBLISHED' }), ['end']);
    assert.deepEqual(allowedTransitions({ ...activity, status: 'ENDED' }), ['archive']);
    assert.deepEqual(allowedTransitions({ ...activity, capabilities: { ...activity.capabilities, canManage: false } }), []);
  });
  it('validates target checkin days and formats progress/version copy for M12-FE-04', () => {
    assert.match(validateTargetCheckinDays(null), /不可清空/);
    assert.equal(validateTargetCheckinDays(undefined), '');
    assert.equal(validateTargetCheckinDays(30), '');
    assert.match(validateTargetCheckinDays(0), /1–366/);
    assert.match(validateTargetCheckinDays(400), /1–366/);
    assert.equal(formatTargetProgressLabel(null, 0), '');
    assert.equal(formatTargetProgressLabel(7, 2), '目标 7 天 · 已完成 2 天');
    assert.equal(formatTargetProgressLabel(7, 7), '目标已达成 · 7 天');
    assert.equal(formatTargetProgressLabel(7, 9), '目标已达成 · 7 天');
    assert.match(formatRuleVersionHint(2, '2026-11-18T01:00:00.000Z'), /规则版本 v2/);
    assert.match(validateActivity({ ...base, targetCheckinDays: 400 }), /1–366/);
    assert.match(
      validateActivity({
        type: 'SIGNIN',
        title: '签到活动',
        timezone: 'Asia/Shanghai',
        targetCheckinDays: 3,
        rules: defaultRules('SIGNIN'),
      }),
      /不再支持签到/,
    );
  });

  it('builds group-scoped activity list query for M12-FE-01', () => {
    assert.equal(activityListQuery(1), 'page=1&pageSize=20');
    assert.equal(activityListQuery(2, 1, 'PUBLISHED', '阅读 A', 'g-1'), 'page=2&pageSize=1&status=PUBLISHED&title=%E9%98%85%E8%AF%BB%20A&groupId=g-1');
    assert.equal(activityListQuery(1, 20, undefined, '  ', undefined), 'page=1&pageSize=20');
  });
});
