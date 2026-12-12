const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  defaultPresetFields,
  defaultSummaryRange,
  formatCompletionRate,
  mapSummaryError,
  shouldRequestMaskedPhone,
  summarizeOverviewMetrics,
  validateSummaryRange,
} = require('../.test-build/services/summary.js');
const { AppError } = require('../.test-build/services/http.js');

describe('M5-FE-03 summary helpers', () => {
  it('validates ranges and formats overview metrics', () => {
    assert.equal(validateSummaryRange('2026-11-01', '2026-11-16'), '');
    assert.match(validateSummaryRange('2026-11-16', '2026-11-01'), /结束日期/);
    assert.match(validateSummaryRange('2025-01-01', '2026-12-31'), /366/);
    const range = defaultSummaryRange(new Date('2026-11-16T08:00:00+08:00'));
    assert.equal(range.from, '2026-11-01');
    assert.equal(range.to, '2026-11-16');
    assert.equal(formatCompletionRate(0.5), '50.00%');
    const metrics = summarizeOverviewMetrics({
      participantCount: 10,
      requiredDays: 20,
      completedDays: 12,
      completionRate: 0.6,
      submissionCount: 15,
      attachmentCount: 3,
      maxStreak: 5,
    });
    assert.ok(metrics.some((item) => item.label === '完成率' && item.value === '60.00%'));
    assert.ok(metrics.some((item) => item.label === '参与人数' && item.value === '10'));
  });

  it('never requests masked phone unless explicitly enabled', () => {
    assert.equal(shouldRequestMaskedPhone(false), false);
    assert.equal(shouldRequestMaskedPhone(true), true);
    assert.ok(!defaultPresetFields(false).includes('PHONE_MASKED'));
    assert.ok(defaultPresetFields(true).includes('PHONE_MASKED'));
  });

  it('maps summary permission and conflict errors', () => {
    assert.match(mapSummaryError(new AppError('x', 'FORBIDDEN')), /敏感字段/);
    assert.match(mapSummaryError(new AppError('x', 'RESOURCE_NOT_FOUND')), /发起人权限/);
    assert.match(mapSummaryError(new AppError('冲突', 'CONFLICT')), /冲突/);
  });
});
