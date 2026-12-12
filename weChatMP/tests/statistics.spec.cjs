const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  buildMonthGrid,
  buildYearMonthCards,
  calendarStatusClass,
  formatCompletionRate,
  formatYearMonth,
  pickDefaultYear,
  shiftYear,
  shiftYearMonth,
  summarizeMonthMetrics,
  summarizeYearMetrics,
  validateYear,
  validateYearMonth,
  weekdayLabels,
  yearHasSignal,
  mapStatisticsError,
} = require('../.test-build/services/statistics.js');
const { AppError } = require('../.test-build/services/http.js');

describe('M5-FE-01 statistics month helpers', () => {
  it('validates and shifts year-month', () => {
    assert.equal(validateYearMonth(2026, 11), '');
    assert.match(validateYearMonth(1899, 1), /年份/);
    assert.match(validateYearMonth(2026, 13), /月份/);
    assert.deepEqual(shiftYearMonth(2026, 1, -1), { year: 2025, month: 12 });
    assert.deepEqual(shiftYearMonth(2025, 12, 1), { year: 2026, month: 1 });
    assert.equal(formatYearMonth(2026, 3), '2026-03');
  });

  it('builds a sun-first grid with status classes and empty pads', () => {
    const days = [
      { date: '2026-11-01', status: 'COMPLETED', submissionCount: 2 },
      { date: '2026-11-02', status: 'INCOMPLETE', submissionCount: 0 },
      { date: '2026-11-03', status: 'NO_REQUIREMENT', submissionCount: 0 },
    ];
    const cells = buildMonthGrid(2026, 11, days);
    assert.equal(cells.length % 7, 0);
    assert.equal(weekdayLabels().length, 7);
    const first = cells.find((cell) => cell.date === '2026-11-01');
    assert.equal(first.status, 'COMPLETED');
    assert.equal(first.statusClass, 'day--completed');
    assert.equal(first.submissionCount, 2);
    assert.equal(calendarStatusClass('INCOMPLETE'), 'day--incomplete');
    assert.equal(calendarStatusClass('NO_REQUIREMENT'), 'day--none');
  });

  it('formats metrics and maps statistics errors', () => {
    const metrics = summarizeMonthMetrics({
      requiredDays: 20,
      completedDays: 14,
      completionRate: 0.7,
      submissionCount: 16,
      maxStreak: 5,
    });
    assert.equal(formatCompletionRate(0.7), '70.00%');
    assert.ok(metrics.some((item) => item.label === '完成率' && item.value === '70.00%'));
    assert.ok(metrics.some((item) => item.label === '完成天数' && item.value === '14'));
    assert.equal(mapStatisticsError(new AppError('x', 'RESOURCE_NOT_FOUND')), '活动不存在或无权查看');
    assert.match(mapStatisticsError(new AppError('坏参数', 'VALIDATION_FAILED')), /坏参数|参数/);
  });
});

describe('M5-FE-02 statistics year helpers', () => {
  it('picks years without inventing empty history', () => {
    assert.equal(pickDefaultYear([]), null);
    assert.equal(pickDefaultYear([2024, 2026, 2025], 2025), 2025);
    assert.equal(pickDefaultYear([2024, 2026], 2023), 2026);
    assert.equal(validateYear(2026), '');
    assert.match(validateYear(1800), /年份/);
    assert.equal(shiftYear(2026, -1), 2025);
  });

  it('builds 12 month cards and year metrics with active months', () => {
    const cards = buildYearMonthCards([
      {
        month: 1,
        requiredDays: 20,
        completedDays: 10,
        completionRate: 0.5,
        submissionCount: 12,
        maxStreak: 4,
      },
      {
        month: 3,
        requiredDays: 5,
        completedDays: 0,
        completionRate: 0,
        submissionCount: 0,
        maxStreak: 0,
      },
    ]);
    assert.equal(cards.length, 12);
    assert.equal(cards[0].toneClass, 'month--active');
    assert.equal(cards[2].toneClass, 'month--muted');
    assert.equal(cards[1].toneClass, 'month--empty');
    const metrics = summarizeYearMetrics(
      {
        requiredDays: 100,
        completedDays: 40,
        completionRate: 0.4,
        submissionCount: 50,
        maxStreak: 8,
      },
      3,
    );
    assert.ok(metrics.some((item) => item.label === '活跃月份' && item.value === '3'));
    assert.equal(
      yearHasSignal(
        { requiredDays: 0, completedDays: 0, completionRate: 0, submissionCount: 0, maxStreak: 0 },
        0,
      ),
      false,
    );
    assert.equal(
      yearHasSignal(
        { requiredDays: 1, completedDays: 0, completionRate: 0, submissionCount: 0, maxStreak: 0 },
        0,
      ),
      true,
    );
  });
});
