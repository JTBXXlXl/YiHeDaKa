import { HttpStatus } from '@nestjs/common';
import type { ActivityFrequencyType } from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';

const invalid = () =>
  new AppException(ErrorCode.VALIDATION_FAILED, '补卡业务日期无效', HttpStatus.BAD_REQUEST);
const conflict = () =>
  new AppException(ErrorCode.CONFLICT, '补卡日期不符合活动规则', HttpStatus.CONFLICT);

export function parseMakeupDay(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw invalid();
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value)
    throw invalid();
  return date;
}

export function isoWeekday(value: string): number {
  return parseMakeupDay(value).getUTCDay() || 7;
}

export function activityBusinessDay(now: Date, timezone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .formatToParts(now)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function localMidnightUtc(date: Date, timezone: string): Date {
  const desired = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  let guess = desired;
  for (let i = 0; i < 4; i++) {
    const parts = Object.fromEntries(
      formatter.formatToParts(new Date(guess)).map((part) => [part.type, part.value]),
    );
    const shown = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second),
    );
    const delta = desired - shown;
    if (delta === 0) return new Date(guess);
    guess += delta;
  }
  return new Date(guess);
}

export function makeupDeadline(targetDate: string, windowDays: number, timezone: string): Date {
  const day = parseMakeupDay(targetDate);
  const afterWindow = new Date(
    Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() + windowDays + 1),
  );
  return localMidnightUtc(afterWindow, timezone);
}

export function assertMakeupTarget(
  activity: {
    startAt: Date;
    endAt: Date | null;
    timezone: string;
    rule: {
      frequencyType: ActivityFrequencyType;
      weekdays: number[];
      customDates: string[];
    } | null;
  },
  targetDate: string,
  now: Date,
): void {
  parseMakeupDay(targetDate);
  if (
    !activity.rule ||
    targetDate >= activityBusinessDay(now, activity.timezone) ||
    targetDate < activityBusinessDay(activity.startAt, activity.timezone) ||
    (activity.endAt && targetDate > activityBusinessDay(activity.endAt, activity.timezone))
  )
    throw conflict();
  if (activity.rule.frequencyType === 'CUSTOM' && !activity.rule.customDates.includes(targetDate))
    throw conflict();
  if (activity.rule.frequencyType === 'WEEKLY') {
    const weekday = isoWeekday(targetDate);
    if (!activity.rule.weekdays.includes(weekday)) throw conflict();
  }
}
