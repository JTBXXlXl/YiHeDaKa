import { ActivityFrequencyType, ActivityType } from '@prisma/client';
import {
  ActivityRulePolicy,
  parseInstant,
  validTimezone,
} from '../src/modules/activity/activity-rule.policy';

describe('M2-BE-03 activity rule policy', () => {
  const policy = new ActivityRulePolicy();
  const start = new Date('2026-11-14T00:00:00.000Z');
  const end = new Date('2026-11-21T00:00:00.000Z');

  it('normalizes CHECKIN and SIGNIN defaults without mixing content requirements', () => {
    const checkin = policy.normalize(ActivityType.CHECKIN, undefined, 'Asia/Shanghai', start, end);
    expect(checkin.dailySubmissionLimit).toBe(1);
    expect(checkin.contentRule.text.enabled).toBe(true);
    expect(checkin.contentRule.minimumContentTypes).toBe(1);
    const signin = policy.normalize(ActivityType.SIGNIN, undefined, 'Asia/Shanghai', start, end);
    expect(signin.contentRule.minimumContentTypes).toBe(0);
    expect(signin.contentRule.text.enabled).toBe(false);
  });

  it('rejects invalid timezone, frequency/date combinations, windows and empty content', () => {
    expect(() => validTimezone('UTC+8')).toThrow();
    expect(() => parseInstant('2026-11-14T09:00:00', 'startAt')).toThrow();
    expect(() =>
      policy.normalize(
        ActivityType.CHECKIN,
        { frequencyType: ActivityFrequencyType.WEEKLY },
        'Asia/Shanghai',
        start,
        end,
      ),
    ).toThrow();
    expect(() =>
      policy.normalize(
        ActivityType.CHECKIN,
        { frequencyType: ActivityFrequencyType.CUSTOM, customDates: ['2026-02-30'] },
        'Asia/Shanghai',
        start,
        end,
      ),
    ).toThrow();
    expect(() =>
      policy.normalize(
        ActivityType.CHECKIN,
        { dailyStartTime: '22:00', dailyEndTime: '08:00' },
        'Asia/Shanghai',
        start,
        end,
      ),
    ).toThrow();
    expect(() =>
      policy.normalize(
        ActivityType.CHECKIN,
        { contentRule: { text: { enabled: false } } },
        'Asia/Shanghai',
        start,
        end,
      ),
    ).toThrow();
    expect(() =>
      policy.normalize(
        ActivityType.SIGNIN,
        { dailySubmissionLimit: 2 },
        'Asia/Shanghai',
        start,
        end,
      ),
    ).toThrow();
  });

  it('validates custom dates against activity timezone and sorts weekdays', () => {
    const custom = policy.normalize(
      ActivityType.CHECKIN,
      { frequencyType: ActivityFrequencyType.CUSTOM, customDates: ['2026-11-20', '2026-11-14'] },
      'Asia/Shanghai',
      start,
      end,
    );
    expect(custom.customDates).toEqual(['2026-11-14', '2026-11-20']);
    const weekly = policy.normalize(
      ActivityType.CHECKIN,
      { frequencyType: ActivityFrequencyType.WEEKLY, weekdays: [5, 1] },
      'Asia/Shanghai',
      start,
      end,
    );
    expect(weekly.weekdays).toEqual([1, 5]);
    expect(() =>
      policy.normalize(
        ActivityType.CHECKIN,
        { frequencyType: ActivityFrequencyType.CUSTOM, customDates: ['2026-11-13'] },
        'Asia/Shanghai',
        start,
        end,
      ),
    ).toThrow();
  });

  it('normalizes audio rules and rejects duration or SIGNIN misuse', () => {
    const audio = {
      enabled: true,
      required: true,
      maxCount: 1,
      minDurationMs: 3000,
      maxDurationMs: 600000,
    };
    const rule = policy.normalize(
      ActivityType.CHECKIN,
      {
        contentRule: { text: { enabled: false }, audio, minimumContentTypes: 1 },
      },
      'Asia/Shanghai',
      start,
      end,
    );
    expect(rule.contentRule.audio).toEqual(audio);
    const multi = policy.normalize(
      ActivityType.CHECKIN,
      {
        contentRule: {
          text: { enabled: false },
          audio: { ...audio, maxCount: 3 },
          minimumContentTypes: 1,
        },
      },
      'Asia/Shanghai',
      start,
      end,
    );
    expect(multi.contentRule.audio?.maxCount).toBe(3);
    expect(() =>
      policy.normalize(
        ActivityType.CHECKIN,
        {
          contentRule: { audio: { ...audio, maxCount: 6 } },
        },
        'Asia/Shanghai',
        start,
        end,
      ),
    ).toThrow();
    expect(() =>
      policy.normalize(
        ActivityType.CHECKIN,
        {
          contentRule: { audio: { ...audio, minDurationMs: 600001 } },
        },
        'Asia/Shanghai',
        start,
        end,
      ),
    ).toThrow();
    expect(() =>
      policy.normalize(
        ActivityType.SIGNIN,
        {
          contentRule: { audio },
        },
        'Asia/Shanghai',
        start,
        end,
      ),
    ).toThrow();
  });
});
