const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  canApplyMakeup,
  canConfigureMakeup,
  canReviewMakeup,
  canSubmitMakeup,
  defaultMakeupRule,
  isGroupMakeupActivity,
  isTerminalMakeupStatus,
  mapMakeupError,
  summarizeMakeupRule,
  validateMakeupApplyInput,
  validateMakeupRuleInput,
  validateRejectComment,
} = require('../.test-build/services/makeup.js');
const { AppError } = require('../.test-build/services/http.js');

function activity(overrides = {}) {
  return {
    id: 'act-1',
    type: 'CHECKIN',
    title: '每日阅读',
    status: 'PUBLISHED',
    capabilities: {
      canManage: true,
      canSubmit: true,
      canInvite: false,
      canViewProgress: false,
      canManageMakeup: true,
    },
    ...overrides,
  };
}

describe('M4-FE-05 makeup helpers', () => {
  it('validates rule and apply inputs', () => {
    assert.equal(
      validateMakeupRuleInput({
        enabled: true,
        requestWindowDays: 7,
        monthlyQuota: 1,
        activityQuota: null,
        requiresApproval: true,
        restoreStreak: false,
        countForLeaderboard: false,
      }),
      '',
    );
    assert.match(
      validateMakeupRuleInput({
        enabled: true,
        requestWindowDays: 0,
        monthlyQuota: 1,
        activityQuota: null,
        requiresApproval: true,
        restoreStreak: false,
        countForLeaderboard: false,
      }),
      /窗口/,
    );
    assert.equal(validateMakeupApplyInput({ targetDate: '2026-11-01', reason: '漏打' }), '');
    assert.match(validateMakeupApplyInput({ targetDate: '2026/11/01' }), /目标业务日/);
    assert.match(validateRejectComment(''), /驳回/);
    assert.equal(validateRejectComment('材料不足'), '');
  });

  it('gates configure/apply/review/submit by role and status', () => {
    const rule = defaultMakeupRule('act-1');
    assert.equal(canConfigureMakeup(activity()), true);
    assert.equal(
      canConfigureMakeup(
        activity({
          capabilities: {
            canManage: true,
            canSubmit: true,
            canInvite: false,
            canViewProgress: false,
            canManageMakeup: false,
          },
        }),
      ),
      false,
    );
    assert.equal(
      canConfigureMakeup(
        activity({
          groupId: 'g1',
          capabilities: {
            canManage: false,
            canSubmit: true,
            canInvite: false,
            canViewProgress: false,
            canManageMakeup: true,
          },
        }),
      ),
      true,
    );
    assert.equal(isGroupMakeupActivity(activity({ groupId: 'g1' })), true);
    assert.equal(isGroupMakeupActivity(activity()), false);
    assert.equal(canApplyMakeup(activity(), { ...rule, enabled: true }), true);
    assert.equal(canApplyMakeup(activity({ status: 'DRAFT' }), { ...rule, enabled: true }), false);
    assert.equal(canApplyMakeup(activity(), rule), false);
    assert.equal(canReviewMakeup('PENDING'), true);
    assert.equal(canReviewMakeup('APPROVED'), false);
    assert.equal(canSubmitMakeup('APPROVED'), true);
    assert.equal(canSubmitMakeup('PENDING'), false);
    assert.equal(isTerminalMakeupStatus('COMPLETED'), true);
    assert.equal(isTerminalMakeupStatus('PENDING'), false);
  });

  it('summarizes rules and maps makeup errors', () => {
    const lines = summarizeMakeupRule({
      ...defaultMakeupRule('act-1'),
      enabled: true,
      monthlyQuota: null,
      activityQuota: 10,
    });
    assert.ok(lines.some((line) => line.includes('不限')));
    assert.ok(lines.some((line) => line.includes('活动额度')));
    assert.ok(lines.some((line) => line.includes('创建者审批')));
    const groupLines = summarizeMakeupRule(
      {
        ...defaultMakeupRule('act-1'),
        enabled: true,
        requiresApproval: false,
      },
      true,
    );
    assert.ok(groupLines.some((line) => line.includes('圈主')));
    assert.equal(mapMakeupError(new AppError('x', 'MAKEUP_WINDOW_EXPIRED')), '已超过补卡申请期限');
    assert.equal(mapMakeupError(new AppError('x', 'MAKEUP_QUOTA_EXCEEDED')), '本月或本活动补卡次数已用完');
    assert.equal(mapMakeupError(new AppError('x', 'CHECKIN_DAILY_LIMIT_REACHED')), '目标日打卡次数已达上限');
    assert.equal(mapMakeupError(new AppError('x', 'ACTIVITY_MEMBERSHIP_REQUIRED')), '请先通过邀请加入本任务');
    assert.match(mapMakeupError(new AppError('冲突', 'CONFLICT')), /冲突/);
  });
});
