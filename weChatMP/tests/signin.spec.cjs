const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  canCreateSigninSession,
  canOneTapSignin,
  formatCountdown,
  mapSigninError,
  msUntilQrRefresh,
  progressLabel,
  shouldRefreshQrToken,
  validateCreateSession,
  wsSigninUrl,
} = require('../.test-build/services/signin.js');
const { AppError } = require('../.test-build/services/http.js');

function activity(overrides = {}) {
  return {
    id: 'act-1',
    type: 'SIGNIN',
    title: '晨读签到',
    status: 'PUBLISHED',
    capabilities: { canManage: true, canSubmit: true, canInvite: true, canViewProgress: true },
    ...overrides,
  };
}

describe('M4-FE-04 signin helpers', () => {
  it('validates session create window and title', () => {
    const now = Date.parse('2026-11-16T08:00:00+08:00');
    assert.equal(
      validateCreateSession(
        {
          title: '第一节',
          startsAt: '2026-11-16T08:00:00.000Z',
          endsAt: '2026-11-16T09:00:00.000Z',
        },
        now,
      ),
      '',
    );
    assert.match(validateCreateSession({ title: '', startsAt: '2026-11-16T08:00:00.000Z', endsAt: '2026-11-16T09:00:00.000Z' }, now), /场次名称/);
    assert.match(
      validateCreateSession(
        {
          title: '过期',
          startsAt: '2026-11-15T06:00:00.000Z',
          endsAt: '2026-11-15T07:00:00.000Z',
        },
        now,
      ),
      /结束时间必须晚于当前时间/,
    );
  });

  it('gates create and one-tap by activity capabilities', () => {
    assert.equal(canCreateSigninSession(activity()), true);
    assert.equal(canOneTapSignin(activity()), true);
    assert.equal(canCreateSigninSession(activity({ type: 'CHECKIN' })), false);
    assert.equal(canCreateSigninSession(activity({ capabilities: { canManage: false, canSubmit: true, canInvite: false, canViewProgress: false } })), false);
    assert.equal(canOneTapSignin(activity({ capabilities: { canManage: true, canSubmit: false, canInvite: false, canViewProgress: true } })), false);
  });

  it('maps signin token and rate-limit errors', () => {
    assert.equal(mapSigninError(new AppError('x', 'SIGNIN_TOKEN_EXPIRED')), '签到码已过期，请让发起人刷新后重试');
    assert.equal(mapSigninError(new AppError('x', 'SIGNIN_TOKEN_CONSUMED')), '本场已签到，无需重复操作');
    assert.equal(mapSigninError(new AppError('x', 'SIGNIN_TOKEN_INVALID')), '签到码无效，请重新扫码');
    assert.equal(mapSigninError(new AppError('x', 'RATE_LIMITED')), '操作过于频繁，请稍后再试');
    assert.equal(mapSigninError(new AppError('x', 'ACTIVITY_MEMBERSHIP_REQUIRED')), '请先通过邀请加入本任务');
    assert.equal(shouldRefreshQrToken(new AppError('x', 'SIGNIN_TOKEN_EXPIRED')), true);
    assert.equal(shouldRefreshQrToken(new AppError('x', 'SIGNIN_TOKEN_INVALID')), false);
  });

  it('formats progress, countdown and websocket url', () => {
    assert.equal(
      progressLabel({ signed: 3, expected: 10, unsigned: 7, completionRate: 30 }),
      '已签 3/10 · 未签 7 · 完成率 30%',
    );
    const expiresAt = new Date(Date.now() + 4500).toISOString();
    assert.match(formatCountdown(expiresAt), /秒后刷新|已过期/);
    assert.ok(msUntilQrRefresh(new Date(Date.now() + 5000).toISOString()) <= 3500);
    assert.equal(wsSigninUrl('http://127.0.0.1:3000/api/v1'), 'ws://127.0.0.1:3000/api/v1/ws/signin');
    assert.equal(wsSigninUrl('https://api.easyhe.example.com/api/v1'), 'wss://api.easyhe.example.com/api/v1/ws/signin');
  });
});
