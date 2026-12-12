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
          scopeType: 'GROUP',
          scopeId: 'g1',
          periodType: 'WEEK',
          memberCount: 2,
          completionConfigured: false,
          totals: {
            from: '2026-11-01',
            to: '2026-11-18',
            memberCount: 2,
            requiredMemberDays: null,
            completedMemberDays: null,
            completionRate: null,
            validSubmissionCount: 3,
            eligibleSubmissionCount: 2,
          },
          items: [],
          total: 0,
          page: 1,
          pageSize: 50,
        },
        message: 'success',
      },
    });
  },
};

const {
  canViewCompletionStats,
  completionStatisticsService,
  formatStatsCount,
  formatStatsRate,
  mapCompletionStatsError,
  validateCompletionStatsQuery,
} = require('../.test-build/services/completion-statistics.js');
const { AppError } = require('../.test-build/services/http.js');

describe('completion-statistics helpers (M14-FE-04)', () => {
  it('gates stats to OWNER/ADMIN only', () => {
    assert.equal(canViewCompletionStats({ myRole: 'OWNER', status: 'ACTIVE' }), true);
    assert.equal(canViewCompletionStats({ myRole: 'ADMIN', status: 'ACTIVE' }), true);
    assert.equal(canViewCompletionStats({ myRole: 'MEMBER', status: 'ACTIVE' }), false);
    assert.equal(canViewCompletionStats({ myRole: 'OWNER', status: 'DISSOLVED' }), false);
  });

  it('validates range and task/plan scopeId', () => {
    assert.equal(
      validateCompletionStatsQuery({
        scopeType: 'GROUP',
        periodType: 'WEEK',
        from: '2026-11-01',
        to: '2026-11-18',
      }),
      '',
    );
    assert.match(
      validateCompletionStatsQuery({
        scopeType: 'TASK',
        periodType: 'DAY',
        from: '2026-11-01',
        to: '2026-11-18',
      }),
      /选择/,
    );
  });

  it('formats null completion metrics as dashes', () => {
    assert.equal(formatStatsCount(null), '—');
    assert.equal(formatStatsRate(null), '—');
    assert.equal(formatStatsRate(0.5), '50.0%');
  });

  it('maps forbidden/conflict errors', () => {
    assert.match(mapCompletionStatsError(new AppError('x', 'FORBIDDEN')), /圈主|管理员/);
    assert.match(mapCompletionStatsError(new AppError('x', 'CONFLICT')), /校准/);
  });

  it('calls completion-statistics path', async () => {
    await completionStatisticsService.query('g1', {
      scopeType: 'GROUP',
      periodType: 'CUSTOM',
      from: '2026-11-01',
      to: '2026-11-18',
    });
    assert.ok(global.lastRequest.url.includes('/api/v1/groups/g1/completion-statistics?'));
    assert.ok(global.lastRequest.url.includes('periodType=CUSTOM'));
    assert.ok(global.lastRequest.url.includes('from=2026-11-01'));
  });
});
