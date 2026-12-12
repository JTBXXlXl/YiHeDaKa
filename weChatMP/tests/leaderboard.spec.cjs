const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const calls = [];
global.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  getStorageSync: () => '',
  setStorageSync: () => undefined,
  removeStorageSync: () => undefined,
  request: (input) => {
    calls.push(input);
    const metric = /metric=([^&]+)/.exec(input.url || '')?.[1] || 'WEEKLY_CHECKIN';
    const decoded = decodeURIComponent(metric);
    input.success({
      statusCode: 200,
      header: {},
      data: {
        code: 'OK',
        message: 'success',
        data: {
          metric: decoded,
          metricVersion: 1,
          periodType: decoded === 'MONTHLY_CHECKIN' || /-\d{2}$/.test(input.url) ? 'MONTH' : 'WEEK',
          period: '2026-W47',
          items: [
            {
              rank: 1,
              userId: 'u1',
              nickname: '甲',
              avatarUrl: null,
              value: decoded === 'RECORDING_DURATION' ? '125000' : 3,
              tied: false,
            },
          ],
          total: 1,
          page: 1,
          pageSize: 20,
        },
      },
    });
  },
};

const {
  GROUP_LEADERBOARD_METRICS,
  SLICE_METRICS,
  canViewGroupLeaderboard,
  emptyLeaderboardCopy,
  formatCompletedDaysValue,
  formatLeaderboardValue,
  formatPeriodLabel,
  isGroupLeaderboardMetric,
  isSliceMetric,
  leaderboardCopy,
  leaderboardService,
  mapLeaderboardError,
  metricForGroupTab,
  metricForPeriodType,
  periodTypeForMetric,
  shiftIsoWeek,
  shiftMonth,
  shanghaiCalendarDate,
  subtitleForGroupTab,
  toIsoWeekPeriod,
  toMonthPeriod,
} = require('../.test-build/services/leaderboard.js');
const { AppError } = require('../.test-build/services/http.js');

describe('M10-FE-01 group leaderboard helpers', () => {
  it('gates view to active members only', () => {
    assert.equal(canViewGroupLeaderboard({ myRole: 'MEMBER', status: 'ACTIVE' }), true);
    assert.equal(canViewGroupLeaderboard({ myRole: 'OWNER', status: 'ACTIVE' }), true);
    assert.equal(canViewGroupLeaderboard({ myRole: 'MEMBER', status: 'DISSOLVED' }), false);
    assert.equal(canViewGroupLeaderboard({ status: 'ACTIVE' }), false);
    assert.equal(
      canViewGroupLeaderboard({ myRole: 'MEMBER', status: 'ACTIVE', myMemberStatus: 'DISABLED' }),
      false,
    );
  });

  it('exposes five metrics while keeping completed-day slice helpers', () => {
    assert.deepEqual([...SLICE_METRICS], ['WEEKLY_CHECKIN', 'MONTHLY_CHECKIN']);
    assert.equal(isSliceMetric('WEEKLY_CHECKIN'), true);
    assert.equal(isSliceMetric('BOOK_COUNT'), false);
    assert.equal(isGroupLeaderboardMetric('BOOK_COUNT'), true);
    assert.equal(isGroupLeaderboardMetric('RECORDING_DURATION'), true);
    assert.ok(GROUP_LEADERBOARD_METRICS.includes('RECORDING_COUNT'));
    assert.equal(metricForPeriodType('WEEK'), 'WEEKLY_CHECKIN');
    assert.equal(metricForPeriodType('MONTH'), 'MONTHLY_CHECKIN');
    assert.equal(periodTypeForMetric('MONTHLY_CHECKIN'), 'MONTH');
    assert.equal(metricForGroupTab('COMPLETED_DAYS', 'WEEK'), 'WEEKLY_CHECKIN');
    assert.equal(metricForGroupTab('COMPLETED_DAYS', 'MONTH'), 'MONTHLY_CHECKIN');
    assert.equal(metricForGroupTab('BOOK_COUNT', 'WEEK'), 'BOOK_COUNT');
    assert.match(subtitleForGroupTab('RECORDING_DURATION'), /时长/);
  });

  it('formats periods, values and empty copy', () => {
    assert.match(toIsoWeekPeriod(new Date('2026-11-17T00:00:00+08:00')), /^\d{4}-W\d{2}$/);
    assert.equal(toMonthPeriod(new Date('2026-11-17T01:00:00+08:00')), '2026-11');
    assert.deepEqual(shanghaiCalendarDate(new Date('2026-11-17T01:00:00+08:00')), {
      year: 2026,
      month: 11,
      day: 17,
    });
    assert.equal(formatPeriodLabel('MONTH', '2026-11'), '2026年11月');
    assert.match(formatPeriodLabel('WEEK', '2026-W47'), /第47周/);
    assert.equal(shiftMonth('2026-11', -1), '2026-10');
    assert.equal(shiftMonth('2026-01', -1), '2025-12');
    assert.match(shiftIsoWeek('2026-W47', -1), /^\d{4}-W\d{2}$/);
    assert.equal(emptyLeaderboardCopy('WEEK'), leaderboardCopy.emptyCompletedWeek);
    assert.equal(emptyLeaderboardCopy('MONTH', 'BOOK_COUNT'), leaderboardCopy.emptyBooks);
    assert.equal(formatCompletedDaysValue(3), '3 天');
    assert.equal(formatLeaderboardValue('BOOK_COUNT', 2), '2 本');
    assert.equal(formatLeaderboardValue('RECORDING_COUNT', 4), '4 条');
    assert.equal(formatLeaderboardValue('RECORDING_DURATION', '125000'), '2 分 5 秒');
    assert.match(leaderboardCopy.soleHint, /只有你/);
  });

  it('maps errors without leaking metrics', () => {
    assert.equal(mapLeaderboardError(new AppError('x', 'FORBIDDEN')), leaderboardCopy.forbidden);
    assert.equal(
      mapLeaderboardError(new AppError('x', 'RESOURCE_NOT_FOUND')),
      leaderboardCopy.notFound,
    );
    assert.equal(
      mapLeaderboardError(new AppError('x', 'FORBIDDEN'), { groupDissolved: true }),
      leaderboardCopy.dissolved,
    );
    assert.match(mapLeaderboardError(new AppError('网络异常', 'NETWORK_ERROR')), /网络/);
  });

  it('requests all five metric paths and rejects unknown metric', async () => {
    calls.length = 0;
    await leaderboardService.list('g1', { metric: 'WEEKLY_CHECKIN', period: '2026-W47', page: 1 });
    await leaderboardService.list('g1', { metric: 'BOOK_COUNT', period: '2026-11' });
    await leaderboardService.list('g1', {
      metric: 'RECORDING_DURATION',
      period: '2026-W47',
    });
    assert.equal(calls.length, 3);
    assert.match(calls[0].url, /metric=WEEKLY_CHECKIN/);
    assert.match(calls[1].url, /metric=BOOK_COUNT/);
    assert.match(calls[2].url, /metric=RECORDING_DURATION/);

    await assert.rejects(
      () => leaderboardService.list('g1', { metric: 'UNKNOWN', period: '2026-11' }),
      /不支持的排行指标/,
    );
  });
});
