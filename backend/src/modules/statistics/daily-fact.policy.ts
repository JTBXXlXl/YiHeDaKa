import type { ActivityFrequencyType } from '@prisma/client';
import { activityBusinessDay, isoWeekday, parseMakeupDay } from '../makeup/makeup-date.policy';

export interface DailySchedule {
  timezone: string;
  startAt: Date;
  endAt: Date | null;
  frequencyType: ActivityFrequencyType;
  weekdays: number[];
  customDates: string[];
  dailyStartTime: string | null;
  dailyEndTime: string | null;
  joinedAt: Date | null;
  leftAt: Date | null;
}

export function requiredDay(schedule: DailySchedule, day: string): boolean {
  parseMakeupDay(day);
  const start = activityBusinessDay(schedule.startAt, schedule.timezone);
  const joined = schedule.joinedAt
    ? activityBusinessDay(schedule.joinedAt, schedule.timezone)
    : start;
  if (
    day < start ||
    day < joined ||
    (schedule.endAt && day > activityBusinessDay(schedule.endAt, schedule.timezone)) ||
    (schedule.leftAt && day > activityBusinessDay(schedule.leftAt, schedule.timezone))
  )
    return false;
  if (schedule.frequencyType === 'CUSTOM') return schedule.customDates.includes(day);
  if (schedule.frequencyType === 'WEEKLY') return schedule.weekdays.includes(isoWeekday(day));
  return true;
}

export function onTime(schedule: DailySchedule, day: string, submittedAt: Date): boolean {
  if (activityBusinessDay(submittedAt, schedule.timezone) !== day) return false;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: schedule.timezone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(submittedAt)
      .map((item) => [item.type, item.value]),
  );
  const time = `${parts.hour}:${parts.minute}`;
  return (
    (!schedule.dailyStartTime || time >= schedule.dailyStartTime) &&
    (!schedule.dailyEndTime || time <= schedule.dailyEndTime)
  );
}
