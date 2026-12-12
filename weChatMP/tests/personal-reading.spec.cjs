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
    const url = String(input.url || '');
    let data = {};
    if (url.includes('/statistics/reading')) {
      data = {
        periodType: 'WEEK',
        period: '2026-W47',
        metricVersion: 1,
        completedDays: 2,
        leaderboardCompletedDays: 1,
        bookCount: 3,
        recordingCount: 4,
        recordingDurationMs: '125000',
      };
    } else if (url.includes('/participation') && input.method === 'PUT') {
      data = { enabled: Boolean(input.data && input.data.enabled) };
    } else if (url.includes('/participation')) {
      data = { enabled: false };
    } else if (url.includes('/leaderboards/global')) {
      data = {
        scope: 'GLOBAL',
        metric: 'WEEKLY_CHECKIN',
        metricVersion: 1,
        periodType: 'WEEK',
        period: '2026-W47',
        items: [
          {
            rank: 1,
            userId: 'u1',
            nickname: '甲',
            avatarUrl: null,
            value: 2,
            tied: false,
          },
        ],
        total: 1,
        page: 1,
        pageSize: 20,
      };
    }
    input.success({
      statusCode: 200,
      header: {},
      data: { code: 'OK', message: 'success', data },
    });
  },
};

const {
  emptyBoardCopy,
  formatDurationMs,
  formatGlobalValue,
  isGlobalMetric,
  metricForGlobalTab,
  personalReadingCopy,
  personalReadingService,
  tabForGlobalMetric,
} = require('../.test-build/services/personal-reading.js');
const { AppError } = require('../.test-build/services/http.js');

describe('M10-FE-02 personal reading helpers', () => {
  it('maps metric tabs without mixing group scope copy', () => {
    assert.match(personalReadingCopy.statsScope, /个人/);
    assert.match(personalReadingCopy.globalScope, /全站/);
    assert.match(personalReadingCopy.groupScopeHint, /圈子/);
    assert.equal(metricForGlobalTab('COMPLETED_DAYS', 'WEEK'), 'WEEKLY_CHECKIN');
    assert.equal(metricForGlobalTab('COMPLETED_DAYS', 'MONTH'), 'MONTHLY_CHECKIN');
    assert.equal(metricForGlobalTab('BOOK_COUNT', 'WEEK'), 'BOOK_COUNT');
    assert.equal(tabForGlobalMetric('RECORDING_DURATION'), 'RECORDING_DURATION');
    assert.equal(isGlobalMetric('BOOK_COUNT'), true);
    assert.equal(isGlobalMetric('UNKNOWN'), false);
    assert.equal(emptyBoardCopy('WEEK'), personalReadingCopy.emptyWeek);
  });

  it('formats duration string and global values safely', () => {
    assert.equal(formatDurationMs('0'), '0 秒');
    assert.equal(formatDurationMs('125000'), '2 分 5 秒');
    assert.equal(formatDurationMs('3600000'), '1 小时');
    assert.equal(formatGlobalValue('WEEKLY_CHECKIN', 3), '3 天');
    assert.equal(formatGlobalValue('BOOK_COUNT', 2), '2 本');
    assert.equal(formatGlobalValue('RECORDING_COUNT', 4), '4 条');
    assert.equal(formatGlobalValue('RECORDING_DURATION', '90000'), '1 分 30 秒');
  });

  it('calls personal reading and global APIs with FE paths', async () => {
    calls.length = 0;
    const stat = await personalReadingService.getStat('2026-W47');
    assert.equal(stat.completedDays, 2);
    assert.equal(stat.recordingDurationMs, '125000');
    assert.match(calls[0].url, /\/statistics\/reading\?period=2026-W47/);

    const part = await personalReadingService.getParticipation();
    assert.equal(part.enabled, false);
    assert.match(calls[1].url, /\/leaderboards\/global\/participation/);

    await personalReadingService.setParticipation(true);
    assert.equal(calls[2].method, 'PUT');
    assert.deepEqual(calls[2].data, { enabled: true });

    const board = await personalReadingService.listGlobal({
      metric: 'WEEKLY_CHECKIN',
      period: '2026-W47',
      page: 1,
    });
    assert.equal(board.scope, 'GLOBAL');
    assert.match(calls[3].url, /\/leaderboards\/global\?/);
    assert.match(calls[3].url, /metric=WEEKLY_CHECKIN/);
  });

  it('rejects invalid completed-day period locally', async () => {
    await assert.rejects(
      () => personalReadingService.listGlobal({ metric: 'WEEKLY_CHECKIN', period: '2026-11' }),
      (error) => error instanceof AppError && error.code === 'VALIDATION_FAILED',
    );
    await assert.rejects(
      () => personalReadingService.listGlobal({ metric: 'MONTHLY_CHECKIN', period: '2026-W47' }),
      (error) => error instanceof AppError && error.code === 'VALIDATION_FAILED',
    );
  });
});

