import { businessDateAt } from '../statistics/completion-business-day';

export function localMinute(instant: Date, timezone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(instant)
      .map((part) => [part.type, part.value]),
  );
  return Number(parts.hour) * 60 + Number(parts.minute);
}

export function minuteOf(value: string | null): number | null {
  if (!value || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return null;
  const [hour, minute] = value.split(':').map(Number);
  return hour * 60 + minute;
}

export function reminderWindow(
  now: Date,
  timezone: string,
  start: string | null,
  end: string | null,
): { due: boolean; expiresAt: Date } {
  const minute = localMinute(now, timezone);
  const startMinute = minuteOf(start) ?? 0;
  const endMinute = minuteOf(end) ?? 1439;
  const triggerMinute = end ? Math.max(startMinute, endMinute - 30) : 1200;
  const due = minute >= triggerMinute && minute <= endMinute;
  return { due, expiresAt: new Date(now.getTime() + Math.max(0, endMinute - minute + 1) * 60_000) };
}

export function quietAt(now: Date, timezone: string): boolean {
  const minute = localMinute(now, timezone);
  return minute >= 1320 || minute < 480;
}

export function taskBusinessDate(now: Date, timezone: string): string {
  return businessDateAt(now, timezone);
}

export function personalReminderWindow(
  now: Date,
  timezone: string,
  time: string,
  weekdays: number[],
): { due: boolean; expiresAt: Date } {
  const target = minuteOf(time);
  if (target === null) return { due: false, expiresAt: now };
  const minute = localMinute(now, timezone);
  const date = taskBusinessDate(now, timezone);
  const weekday = ((new Date(`${date}T00:00:00.000Z`).getUTCDay() + 6) % 7) + 1;
  const due =
    (weekdays.length === 0 || weekdays.includes(weekday)) &&
    minute >= target &&
    minute < target + 5;
  return { due, expiresAt: new Date(now.getTime() + Math.max(0, target + 5 - minute) * 60_000) };
}
