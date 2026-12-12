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
});
