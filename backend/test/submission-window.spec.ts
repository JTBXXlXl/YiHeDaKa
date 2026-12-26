import {
  isActivityExpired,
  isSubmissionWindowOpen,
} from '../src/modules/activity/submission-window';

describe('submission window', () => {
  const activity = {
    status: 'PUBLISHED',
    type: 'CHECKIN',
    timezone: 'Asia/Shanghai',
    startAt: new Date('2026-12-15T01:00:00Z'),
    endAt: new Date('2026-12-16T01:00:00Z'),
    rule: {
      frequencyType: 'DAILY',
      weekdays: [],
      customDates: [],
      dailyStartTime: '09:00',
      dailyEndTime: '18:00',
    },
  };
  it('allows the start instant and rejects the exact expiry instant', () => {
    expect(isSubmissionWindowOpen(activity, activity.startAt)).toBe(true);
    expect(isSubmissionWindowOpen(activity, new Date(activity.startAt.getTime() - 1))).toBe(false);
    expect(isSubmissionWindowOpen(activity, activity.endAt)).toBe(false);
    expect(isActivityExpired(activity, activity.endAt)).toBe(true);
  });
  it('uses the activity timezone and daily window', () => {
    expect(isSubmissionWindowOpen(activity, new Date('2026-12-15T10:00:59Z'))).toBe(true);
    expect(isSubmissionWindowOpen(activity, new Date('2026-12-15T10:01:00Z'))).toBe(false);
  });
  it('enforces weekly and custom dates', () => {
    expect(
      isSubmissionWindowOpen(
        { ...activity, rule: { ...activity.rule, frequencyType: 'WEEKLY', weekdays: [1] } },
        activity.startAt,
      ),
    ).toBe(false);
    expect(
      isSubmissionWindowOpen(
        { ...activity, rule: { ...activity.rule, frequencyType: 'WEEKLY', weekdays: [2] } },
        activity.startAt,
      ),
    ).toBe(true);
    expect(
      isSubmissionWindowOpen(
        { ...activity, rule: { ...activity.rule, frequencyType: 'CUSTOM', customDates: [] } },
        activity.startAt,
      ),
    ).toBe(false);
  });
  it('rejects ended and draft tasks', () => {
    for (const status of ['ENDED', 'DRAFT', 'ARCHIVED']) {
      expect(isSubmissionWindowOpen({ ...activity, status }, activity.startAt)).toBe(false);
    }
  });
});
