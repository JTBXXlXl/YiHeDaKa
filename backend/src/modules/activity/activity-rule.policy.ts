import { HttpStatus, Injectable } from '@nestjs/common';
import { ActivityFrequencyType, ActivityType } from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { ActivityContentRuleDto, ActivityRuleInputDto } from './activity.dto';

const invalid = (message: string) =>
  new AppException(ErrorCode.VALIDATION_FAILED, message, HttpStatus.BAD_REQUEST);
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export interface NormalizedContentPart {
  enabled: boolean;
  required: boolean;
  maxLength?: number;
  maxCount?: number;
}
export interface NormalizedAudioContentPart extends NormalizedContentPart {
  maxCount: number;
  minDurationMs: number;
  maxDurationMs: number;
}
export interface NormalizedContentRule {
  text: NormalizedContentPart;
  image: NormalizedContentPart;
  file: NormalizedContentPart;
  video?: NormalizedContentPart;
  location?: NormalizedContentPart;
  audio?: NormalizedAudioContentPart;
  minimumContentTypes: number;
}

function audioPart(
  input: ActivityContentRuleDto | undefined,
  base: NormalizedAudioContentPart | undefined,
): NormalizedAudioContentPart {
  const raw = input?.audio;
  const enabled = raw?.enabled ?? base?.enabled ?? false;
  const required = raw?.required ?? base?.required ?? false;
  const maxCount = raw?.maxCount ?? base?.maxCount ?? 1;
  const minDurationMs = raw?.minDurationMs ?? base?.minDurationMs ?? 3000;
  const maxDurationMs = raw?.maxDurationMs ?? base?.maxDurationMs ?? 600000;
  if (
    (required && !enabled) ||
    !Number.isInteger(maxCount) ||
    maxCount < 1 ||
    maxCount > 5 ||
    !Number.isInteger(minDurationMs) ||
    minDurationMs < 0 ||
    !Number.isInteger(maxDurationMs) ||
    maxDurationMs < 1 ||
    maxDurationMs > 600000 ||
    minDurationMs > maxDurationMs
  )
    throw invalid('音频内容规则无效');
  return { enabled, required, maxCount, minDurationMs, maxDurationMs };
}
export interface NormalizedActivityRule {
  frequencyType: ActivityFrequencyType;
  weekdays: number[];
  customDates: string[];
  dailyStartTime: string | null;
  dailyEndTime: string | null;
  dailySubmissionLimit: number;
  contentRule: NormalizedContentRule;
  allowViewOthers: boolean;
}

export function validTimezone(value: string): string {
  if (!/^[A-Za-z_]+(?:\/[A-Za-z0-9_+.-]+)*$/.test(value)) throw invalid('活动时区无效');
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    throw invalid('活动时区无效');
  }
}

export function parseInstant(value: string, field: string): Date {
  if (!/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)) throw invalid(`${field} 必须包含时区偏移`);
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw invalid(`${field} 无效`);
  return date;
}

function businessDate(instant: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day}`;
}

function validBusinessDate(value: string): boolean {
  if (!DAY_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function part(
  input: ActivityContentRuleDto | undefined,
  key: 'text' | 'image' | 'file' | 'video' | 'location',
  base: NormalizedContentPart,
): NormalizedContentPart {
  const raw = input?.[key];
  const enabled = raw?.enabled ?? base.enabled;
  const required = raw?.required ?? base.required;
  if (required && !enabled) throw invalid(`${key} 必填时必须启用`);
  if (key === 'text') {
    const maxLength = raw?.maxLength ?? base.maxLength ?? 5000;
    if (
      !Number.isInteger(maxLength) ||
      maxLength < 1 ||
      maxLength > 5000 ||
      raw?.maxCount !== undefined
    )
      throw invalid('文字规则无效');
    return { enabled, required, maxLength };
  }
  const maxCount =
    raw?.maxCount ??
    base.maxCount ??
    (key === 'image' ? 9 : key === 'video' || key === 'location' ? 1 : 5);
  if (
    !Number.isInteger(maxCount) ||
    maxCount < 1 ||
    maxCount > (key === 'image' ? 9 : key === 'video' || key === 'location' ? 1 : 5) ||
    raw?.maxLength !== undefined
  )
    throw invalid(`${key} 数量规则无效`);
  return { enabled, required, maxCount };
}

@Injectable()
export class ActivityRulePolicy {
  normalize(
    type: ActivityType,
    input: ActivityRuleInputDto | undefined,
    timezone: string,
    startAt: Date,
    endAt: Date | null,
    previous?: NormalizedActivityRule,
  ): NormalizedActivityRule {
    const frequencyType =
      input?.frequencyType ?? previous?.frequencyType ?? ActivityFrequencyType.DAILY;
    const weekdays = input?.weekdays ?? previous?.weekdays ?? [];
    const customDates = input?.customDates ?? previous?.customDates ?? [];
    if (frequencyType === ActivityFrequencyType.DAILY && (weekdays.length || customDates.length))
      throw invalid('每日频率不接受周几或自定义日期');
    if (frequencyType === ActivityFrequencyType.WEEKLY && (!weekdays.length || customDates.length))
      throw invalid('每周频率需要周几');
    if (frequencyType === ActivityFrequencyType.CUSTOM && (!customDates.length || weekdays.length))
      throw invalid('自定义频率需要日期');
    if (
      new Set(weekdays).size !== weekdays.length ||
      weekdays.some((day) => !Number.isInteger(day) || day < 1 || day > 7)
    )
      throw invalid('周几规则无效');
    if (
      new Set(customDates).size !== customDates.length ||
      customDates.some((date) => !validBusinessDate(date))
    )
      throw invalid('自定义日期无效');
    const startDate = businessDate(startAt, timezone);
    const endDate = endAt ? businessDate(endAt, timezone) : null;
    if (customDates.some((date) => date < startDate || (endDate !== null && date > endDate)))
      throw invalid('自定义日期超出活动范围');
    const dailyStartTime = input?.dailyStartTime ?? previous?.dailyStartTime ?? null;
    const dailyEndTime = input?.dailyEndTime ?? previous?.dailyEndTime ?? null;
    if ((dailyStartTime === null) !== (dailyEndTime === null))
      throw invalid('每日时段必须成对设置');
    if (
      dailyStartTime !== null &&
      (!TIME_PATTERN.test(dailyStartTime) ||
        !TIME_PATTERN.test(dailyEndTime!) ||
        dailyStartTime >= dailyEndTime!)
    )
      throw invalid('每日时段无效');
    const dailySubmissionLimit = input?.dailySubmissionLimit ?? previous?.dailySubmissionLimit ?? 1;
    if (
      !Number.isInteger(dailySubmissionLimit) ||
      dailySubmissionLimit < 1 ||
      dailySubmissionLimit > 10
    )
      throw invalid('每日上限无效');
    const baseContent: NormalizedContentRule =
      previous?.contentRule ??
      (type === ActivityType.CHECKIN
        ? {
            text: { enabled: true, required: false, maxLength: 5000 },
            image: { enabled: false, required: false, maxCount: 9 },
            file: { enabled: false, required: false, maxCount: 5 },
            minimumContentTypes: 1,
          }
        : {
            text: { enabled: false, required: false, maxLength: 5000 },
            image: { enabled: false, required: false, maxCount: 9 },
            file: { enabled: false, required: false, maxCount: 5 },
            minimumContentTypes: 0,
          });
    const contentRule: NormalizedContentRule = {
      text: part(input?.contentRule, 'text', baseContent.text),
      image: part(input?.contentRule, 'image', baseContent.image),
      file: part(input?.contentRule, 'file', baseContent.file),
      ...(input?.contentRule?.video || baseContent.video
        ? {
            video: part(
              input?.contentRule,
              'video',
              baseContent.video ?? { enabled: false, required: false, maxCount: 1 },
            ),
          }
        : {}),
      ...(input?.contentRule?.location || baseContent.location
        ? {
            location: part(
              input?.contentRule,
              'location',
              baseContent.location ?? { enabled: false, required: false, maxCount: 1 },
            ),
          }
        : {}),
      ...(input?.contentRule?.audio || baseContent.audio
        ? { audio: audioPart(input?.contentRule, baseContent.audio) }
        : {}),
      minimumContentTypes:
        input?.contentRule?.minimumContentTypes ?? baseContent.minimumContentTypes,
    };
    const enabledCount = [
      contentRule.text,
      contentRule.image,
      contentRule.file,
      contentRule.video,
      contentRule.location,
      contentRule.audio,
    ].filter((item) => item?.enabled).length;
    if (type === ActivityType.CHECKIN) {
      if (
        enabledCount < 1 ||
        contentRule.minimumContentTypes < 1 ||
        contentRule.minimumContentTypes > enabledCount
      )
        throw invalid('打卡内容规则无效');
    } else if (
      dailySubmissionLimit !== 1 ||
      enabledCount !== 0 ||
      contentRule.minimumContentTypes !== 0 ||
      [
        contentRule.text,
        contentRule.image,
        contentRule.file,
        contentRule.video,
        contentRule.location,
        contentRule.audio,
      ].some((item) => item?.required)
    )
      throw invalid('签到不能要求内容或多次提交');
    return {
      frequencyType,
      weekdays: [...weekdays].sort((a, b) => a - b),
      customDates: [...customDates].sort(),
      dailyStartTime,
      dailyEndTime,
      dailySubmissionLimit,
      contentRule,
      allowViewOthers: input?.allowViewOthers ?? previous?.allowViewOthers ?? false,
    };
  }
}
