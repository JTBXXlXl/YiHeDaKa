import {
  businessDateAt,
  endAtFromTargetDays,
  targetLastDate,
} from '../src/modules/activity/target-checkin-window';

describe('target checkin business-day window', () => {
  it('counts thirty local calendar days including the start day', () => {
    const start = new Date('2026-11-27T23:30:00+08:00');
    expect(targetLastDate(start, 'Asia/Shanghai', 30)).toBe('2026-12-26');
    expect(businessDateAt(new Date('2026-12-26T23:59:00+08:00'), 'Asia/Shanghai')).toBe(
      '2026-12-26',
    );
    expect(businessDateAt(new Date('2026-12-27T00:00:00+08:00'), 'Asia/Shanghai')).toBe(
      '2026-12-27',
    );
  });

  it('derives exclusive endAt as next local midnight after the last target day', () => {
    const start = new Date('2026-11-27T23:30:00+08:00');
    const endAt = endAtFromTargetDays(start, 'Asia/Shanghai', 30);
    expect(businessDateAt(endAt, 'Asia/Shanghai')).toBe('2026-12-27');
    expect(endAt.toISOString()).toBe(new Date('2026-12-27T00:00:00+08:00').toISOString());
  });

  it('supports one-day and 366-day windows at Shanghai midnight edges', () => {
    const start = new Date('2026-03-01T00:30:00+08:00');
    expect(targetLastDate(start, 'Asia/Shanghai', 1)).toBe('2026-03-01');
    const oneDayEnd = endAtFromTargetDays(start, 'Asia/Shanghai', 1);
    expect(businessDateAt(oneDayEnd, 'Asia/Shanghai')).toBe('2026-03-02');
    expect(oneDayEnd.toISOString()).toBe(new Date('2026-03-02T00:00:00+08:00').toISOString());

    expect(targetLastDate(start, 'Asia/Shanghai', 366)).toBe('2027-03-01');
    const yearEnd = endAtFromTargetDays(start, 'Asia/Shanghai', 366);
    expect(businessDateAt(yearEnd, 'Asia/Shanghai')).toBe('2027-03-02');
  });
});
