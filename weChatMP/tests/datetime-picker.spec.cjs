const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  buildDateTimeRange,
  buildTimeOnlyRange,
  formatDateTimeDisplay,
  formatTimeDisplay,
  isDateTimeEarlier,
  partsFromValue,
  timeStringFromValue,
  timeValueFromString,
  validateEndDateTime,
  validateEndTimeOnly,
  valueFromParts,
} = require('../.test-build/feature-pages/shared/datetime-picker.js');

function encodeDateTime(value) {
  return value[0] * 24 * 60 + value[1] * 60 + value[2];
}

function encodeTime(value) {
  return value[0] * 60 + value[1];
}

describe('datetime-picker utils', () => {
  it('builds future-capable datetime ranges and formats values', () => {
    const range = buildDateTimeRange(1, 2);
    assert.equal(range[0].length, 4);
    assert.equal(range[1].length, 24);
    assert.equal(range[2].length, 60);
    const value = valueFromParts(range, range[0][2], '09:30');
    assert.match(formatDateTimeDisplay(range, value), /09:30$/);
    const parts = partsFromValue(range, value);
    assert.equal(parts.date, range[0][2]);
    assert.equal(parts.time, '09:30');
  });

  it('keeps end datetime/time from moving earlier than start', () => {
    const range = buildDateTimeRange(0, 5);
    const start = valueFromParts(range, range[0][2], '10:00');
    const earlier = valueFromParts(range, range[0][1], '08:00');
    assert.equal(isDateTimeEarlier(earlier, start), true);
    const fixed = validateEndDateTime(start, earlier);
    assert.ok(encodeDateTime(fixed) >= encodeDateTime(start));

    const timeRange = buildTimeOnlyRange();
    const dailyStart = timeValueFromString(timeRange, '12:00');
    const dailyEarlier = timeValueFromString(timeRange, '08:00');
    const fixedTime = validateEndTimeOnly(dailyStart, dailyEarlier);
    assert.ok(encodeTime(fixedTime) >= encodeTime(dailyStart));
    assert.equal(timeStringFromValue(timeRange, dailyStart), '12:00');
    assert.equal(formatTimeDisplay(timeRange, dailyStart), '12:00');
  });
});
