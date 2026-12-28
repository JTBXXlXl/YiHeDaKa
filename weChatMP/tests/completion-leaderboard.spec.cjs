const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

global.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  getStorageSync: () => '',
  setStorageSync: () => undefined,
  removeStorageSync: () => undefined,
  getRandomValues: ({ length, success }) =>
    success({ randomValues: new Uint8Array(length).fill(7).buffer }),
  request: (input) => {
    global.lastRequest = input;
    input.success({
      statusCode: 200,
      header: {},
      data: {
        code: 'OK',
        data: {
          metricVersion: 2,
          scopeType: 'GROUP',
          scopeId: 'g1',
          metric: 'VALID_SUBMISSION_COUNT',
          periodType: 'WEEK',
          period: '2026-W47',
          requestedRuleVersion: null,
          ruleVersions: [],
          items: [],
          total: 0,
          page: 1,
          pageSize: 20,
        },
        message: 'success',
      },
    });
  },
};

const {
  COMPLETION_LEADERBOARD_METRIC_VERSION,
  completionLeaderboardService,
  findMyEntry,
  formatCompletionLeaderboardValue,
  formatCompletionPeriodLabel,
  groupMetricNeedsRule,
  mapCompletionLeaderboardError,
  periodValueForType,
  validateCompletionLeaderboardQuery,
} = require('../.test-build/services/completion-leaderboard.js');
const { AppError } = require('../.test-build/services/http.js');

describe('completion-leaderboard helpers (M14-FE-03)', () => {
  it('validates query and omits period for ALL', () => {
    assert.equal(
      validateCompletionLeaderboardQuery({
        scopeType: 'GROUP',
        metric: 'VALID_SUBMISSION_COUNT',
        periodType: 'WEEK',
        period: '2026-W47',
      }),
      '',
    );
    assert.match(
      validateCompletionLeaderboardQuery({
        scopeType: 'TASK',
        metric: 'VALID_SUBMISSION_COUNT',
        periodType: 'WEEK',
        period: '2026-W47',
      }),
      /选择/,
    );
    assert.match(
      validateCompletionLeaderboardQuery({
        scopeType: 'GROUP',
        metric: 'VALID_SUBMISSION_COUNT',
        periodType: 'ALL',
        period: '2026-W47',
      }),
      /不需要 period/,
    );
    assert.equal(periodValueForType('ALL'), undefined);
    assert.match(periodValueForType('WEEK') || '', /^\d{4}-W\d{2}$/);
  });

  it('formats values and period labels without M10 units', () => {
    assert.equal(formatCompletionLeaderboardValue('VALID_SUBMISSION_COUNT', 3), '3 次');
    assert.equal(formatCompletionLeaderboardValue('COMPLETED_DAYS', 2), '2 天');
    assert.equal(formatCompletionPeriodLabel('ALL'), '累计');
    assert.equal(COMPLETION_LEADERBOARD_METRIC_VERSION, 2);
    assert.equal(groupMetricNeedsRule('COMPLETED_DAYS'), true);
    assert.equal(groupMetricNeedsRule('VALID_SUBMISSION_COUNT'), false);
  });

  it('finds personal position and keeps zero-value rows eligible', () => {
    const mine = findMyEntry(
      [
        { rank: 1, userId: 'u1', nickname: 'A', avatarUrl: null, value: 2, achievedAt: null, tied: false },
        { rank: 2, userId: 'u2', nickname: 'B', avatarUrl: null, value: 0, achievedAt: null, tied: false },
      ],
      'u2',
    );
    assert.equal(mine.value, 0);
    assert.equal(mine.rank, 2);
  });

  it('maps rule/conflict/not-found errors', () => {
    assert.match(
      mapCompletionLeaderboardError(new AppError('x', 'VALIDATION_FAILED'), {
        scopeType: 'GROUP',
        metric: 'CURRENT_STREAK',
      }),
      /参数无效/,
    );
    assert.match(mapCompletionLeaderboardError(new AppError('x', 'CONFLICT')), /校准/);
    assert.match(mapCompletionLeaderboardError(new AppError('x', 'RESOURCE_NOT_FOUND')), /无权|不存在/);
  });

  it('calls v2 completion-leaderboard path with query', async () => {
    await completionLeaderboardService.list('g1', {
      scopeType: 'GROUP',
      metric: 'VALID_SUBMISSION_COUNT',
      periodType: 'WEEK',
      period: '2026-W47',
      page: 1,
      pageSize: 20,
    });
    assert.ok(global.lastRequest.url.includes('/api/v1/groups/g1/completion-leaderboard?'));
    assert.ok(global.lastRequest.url.includes('scopeType=GROUP'));
    assert.ok(global.lastRequest.url.includes('metric=VALID_SUBMISSION_COUNT'));
    assert.ok(global.lastRequest.url.includes('periodType=WEEK'));
    assert.ok(global.lastRequest.url.includes('period=2026-W47'));
    assert.ok(!global.lastRequest.url.includes('/leaderboards?'));
  });
});
