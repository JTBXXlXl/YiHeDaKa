const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  buildHomeStatCards,
  classifyTodayActivity,
  findDayStatus,
  localDateKey,
  mapHomeError,
  toTodayItem,
} = require('../.test-build/services/home-dashboard.js');
const { AppError } = require('../.test-build/services/http.js');

function activity(overrides = {}) {
  return {
    id: 'act-1',
    type: 'CHECKIN',
    title: '每日阅读',
    status: 'PUBLISHED',
    timezone: 'Asia/Shanghai',
    capabilities: { canManage: false, canSubmit: true, canInvite: false, canViewProgress: false },
    ...overrides,
  };
}

describe('M5-FE-05 home dashboard helpers', () => {
  it('classifies today activity statuses and builds today cards', () => {
    assert.equal(classifyTodayActivity('INCOMPLETE', activity()), 'pending');
    assert.equal(classifyTodayActivity('COMPLETED', activity()), 'done');
    assert.equal(classifyTodayActivity('NO_REQUIREMENT', activity()), 'skip');
    assert.equal(classifyTodayActivity('INCOMPLETE', activity({ type: 'SIGNIN' })), 'skip');
    assert.equal(classifyTodayActivity('INCOMPLETE', activity({ status: 'ENDED' })), 'skip');

    const pending = toTodayItem(activity(), 'pending');
    assert.equal(pending.actionLabel, '去打卡');
    assert.equal(pending.statusLabel, '待完成');
    const done = toTodayItem(activity(), 'done');
    assert.equal(done.actionLabel, '查看');
  });

  it('builds dashboard metrics and reads today from month calendar', () => {
    const stats = buildHomeStatCards({
      maxStreak: 7,
    });
    assert.equal(stats.length, 1);
    assert.ok(stats.some((item) => item.label === '最长连续' && item.value === '7'));

    const status = findDayStatus(
      {
        year: 2026,
        month: 11,
        days: [
          { date: '2026-11-16', status: 'COMPLETED', submissionCount: 1 },
          { date: '2026-11-17', status: 'INCOMPLETE', submissionCount: 0 },
        ],
        summary: {
          requiredDays: 2,
          completedDays: 1,
          completionRate: 0.5,
          submissionCount: 1,
          maxStreak: 3,
        },
      },
      '2026-11-17',
    );
    assert.equal(status, 'INCOMPLETE');
    assert.match(localDateKey(new Date('2026-11-16T12:00:00+08:00')), /^\d{4}-\d{2}-\d{2}$/);
  });

  it('maps home load errors', () => {
    assert.equal(mapHomeError(new AppError('网络连接异常，请检查网络', 'NETWORK_ERROR')), '网络连接异常，请检查网络');
    assert.equal(mapHomeError(new AppError('x', 'SESSION_INVALID')), '登录状态已失效，请重新登录');
    assert.match(mapHomeError(new Error('boom')), /首页加载失败/);
  });
});
