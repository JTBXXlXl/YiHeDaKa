import {
  onTime,
  requiredDay,
  type DailySchedule,
} from '../src/modules/statistics/daily-fact.policy';

describe('M5-BE-01 daily fact policy', () => {
  const base: DailySchedule = {
    timezone: 'Asia/Shanghai',
    startAt: new Date('2026-11-01T00:00:00Z'),
    endAt: null,
    frequencyType: 'DAILY',
    weekdays: [],
    customDates: [],
    dailyStartTime: '08:00',
    dailyEndTime: '22:00',
    joinedAt: new Date('2026-11-03T16:00:00Z'),
    leftAt: null,
  };
  it('uses activity time zone and member join business date', () => {
    expect(requiredDay(base, '2026-11-03')).toBe(false);
    expect(requiredDay(base, '2026-11-04')).toBe(true);
    expect(onTime(base, '2026-11-04', new Date('2026-11-04T00:00:00Z'))).toBe(true);
    expect(onTime(base, '2026-11-04', new Date('2026-11-03T15:59:59Z'))).toBe(false);
    expect(onTime(base, '2026-11-04', new Date('2026-11-04T15:00:00Z'))).toBe(false);
  });
  it('applies weekly and custom frequency to the target date', () => {
    expect(
      requiredDay(
        { ...base, joinedAt: null, frequencyType: 'WEEKLY', weekdays: [1] },
        '2026-11-02',
      ),
    ).toBe(true);
    expect(
      requiredDay(
        { ...base, joinedAt: null, frequencyType: 'WEEKLY', weekdays: [1] },
        '2026-11-03',
      ),
    ).toBe(false);
    expect(
      requiredDay(
        { ...base, joinedAt: null, frequencyType: 'CUSTOM', customDates: ['2026-11-05'] },
        '2026-11-05',
      ),
    ).toBe(true);
  });
});
