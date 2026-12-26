import { businessDateAt } from './target-checkin-window';

type WindowActivity = {
  status: string;
  type: string;
  startAt: Date;
  endAt: Date | null;
  timezone: string;
  rule?: {
    frequencyType: string;
    weekdays: number[];
    customDates: string[];
    dailyStartTime: string | null;
    dailyEndTime: string | null;
  } | null;
};

export function isActivityExpired(
  activity: Pick<WindowActivity, 'status' | 'endAt'>,
  now = new Date(),
) {
  return activity.status === 'PUBLISHED' && !!activity.endAt && now >= activity.endAt;
}

export function isSubmissionWindowOpen(activity: WindowActivity, now = new Date()): boolean {
  if (
    activity.status !== 'PUBLISHED' ||
    now < activity.startAt ||
    (activity.endAt && now >= activity.endAt)
  )
    return false;
  if (activity.type !== 'CHECKIN') return true;
  const rule = activity.rule;
  if (!rule) return false;
  const date = businessDateAt(now, activity.timezone);
  if (rule.frequencyType === 'CUSTOM' && !rule.customDates.includes(date)) return false;
  if (
    rule.frequencyType === 'WEEKLY' &&
    !rule.weekdays.includes(new Date(`${date}T00:00:00Z`).getUTCDay() || 7)
  )
    return false;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: activity.timezone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((part) => [part.type, part.value]),
  );
  const time = `${parts.hour}:${parts.minute}`;
  return (
    (!rule.dailyStartTime || time >= rule.dailyStartTime) &&
    (!rule.dailyEndTime || time <= rule.dailyEndTime)
  );
}
