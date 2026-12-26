import {
  activityBusinessDay,
  assertMakeupTarget,
  isoWeekday,
  makeupDeadline,
  parseMakeupDay,
} from '../src/modules/makeup/makeup-date.policy';

describe('M4-BE-08 makeup business dates', () => {
  it('rejects impossible dates and computes activity-local deadline through DST', () => {
    expect(() => parseMakeupDay('2026-02-30')).toThrow();
    expect(activityBusinessDay(new Date('2026-11-16T15:59:59Z'), 'Asia/Shanghai')).toBe(
      '2026-11-16',
    );
    expect(activityBusinessDay(new Date('2026-11-16T16:00:00Z'), 'Asia/Shanghai')).toBe(
      '2026-11-17',
    );
    expect(makeupDeadline('2026-11-15', 1, 'Asia/Shanghai').toISOString()).toBe(
      '2026-11-16T16:00:00.000Z',
    );
    expect(makeupDeadline('2026-03-07', 1, 'America/New_York').toISOString()).toBe(
      '2026-03-09T04:00:00.000Z',
    );
  });

  it('splits Asia/Shanghai business days at local 23:59 / 00:01 (B9-29)', () => {
    expect(activityBusinessDay(new Date('2026-12-16T15:59:00.000Z'), 'Asia/Shanghai')).toBe(
      '2026-12-16',
    ); // 23:59 CST
    expect(activityBusinessDay(new Date('2026-12-16T16:01:00.000Z'), 'Asia/Shanghai')).toBe(
      '2026-12-17',
    ); // 00:01 CST
  });

  it('requires a past expected activity day', () => {
    const now = new Date('2026-11-16T12:00:00Z');
    const base = {
      startAt: new Date('2026-11-01T00:00:00Z'),
      endAt: null,
      timezone: 'Asia/Shanghai',
      rule: { frequencyType: 'WEEKLY' as const, weekdays: [1], customDates: [] },
    };
    expect(() => assertMakeupTarget(base, '2026-11-10', now)).toThrow();
    expect(() => assertMakeupTarget(base, '2026-11-16', now)).toThrow();
    expect(() => assertMakeupTarget(base, '2026-11-17', now)).toThrow();
    expect(() => assertMakeupTarget(base, '2026-11-02', now)).not.toThrow();
    expect(isoWeekday('2026-11-02')).toBe(1);
    expect(isoWeekday('2026-11-15')).toBe(7);
  });

  it('for DAILY rejects today, future, before start, and after end business day', () => {
    const now = new Date('2026-11-16T12:00:00Z');
    const daily = {
      startAt: new Date('2026-11-10T00:00:00+08:00'),
      endAt: new Date('2026-11-13T00:00:00+08:00'),
      timezone: 'Asia/Shanghai',
      rule: { frequencyType: 'DAILY' as const, weekdays: [], customDates: [] },
    };
    expect(() => assertMakeupTarget(daily, '2026-11-16', now)).toThrow();
    expect(() => assertMakeupTarget(daily, '2026-11-17', now)).toThrow();
    expect(() => assertMakeupTarget(daily, '2026-11-09', now)).toThrow();
    expect(() => assertMakeupTarget(daily, '2026-11-14', now)).toThrow();
    expect(() => assertMakeupTarget(daily, '2026-11-12', now)).not.toThrow();
  });
});
