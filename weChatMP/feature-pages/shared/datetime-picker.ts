export type DateTimeRange = [string[], string[], string[]];
export type DateTimeValue = [number, number, number];
export type TimeRange = [string[], string[]];
export type TimeValue = [number, number];

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function hours(): string[] {
  return Array.from({ length: 24 }, (_, i) => pad(i));
}

function minutes(): string[] {
  return Array.from({ length: 60 }, (_, i) => pad(i));
}

/** Build [dates, hours, minutes] for multi-column picker. pastDays before today, futureDays after. */
export function buildDateTimeRange(pastDays: number, futureDays: number): DateTimeRange {
  const dates: string[] = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  for (let offset = -Math.max(0, pastDays); offset <= Math.max(0, futureDays); offset += 1) {
    const day = new Date(today);
    day.setDate(today.getDate() + offset);
    dates.push(formatDate(day));
  }
  return [dates, hours(), minutes()];
}

export function buildTimeOnlyRange(): TimeRange {
  return [hours(), minutes()];
}

function clampIndex(index: number, length: number): number {
  if (!Number.isFinite(index) || length <= 0) return 0;
  return Math.min(Math.max(0, Math.trunc(index)), length - 1);
}

export function valueFromParts(range: DateTimeRange, date: string, time: string): DateTimeValue {
  const dateIndex = Math.max(0, range[0].indexOf(date));
  const match = /^(\d{2}):(\d{2})$/.exec(time || '');
  const hour = match ? Number(match[1]) : 0;
  const minute = match ? Number(match[2]) : 0;
  return [
    clampIndex(dateIndex >= 0 ? dateIndex : 0, range[0].length),
    clampIndex(hour, range[1].length),
    clampIndex(minute, range[2].length),
  ];
}

export function partsFromValue(
  range: DateTimeRange,
  value: DateTimeValue,
): { date: string; time: string } {
  const date = range[0][clampIndex(value[0], range[0].length)] || formatDate(new Date());
  const hour = range[1][clampIndex(value[1], range[1].length)] || '00';
  const minute = range[2][clampIndex(value[2], range[2].length)] || '00';
  return { date, time: `${hour}:${minute}` };
}

export function formatDateTimeDisplay(range: DateTimeRange, value: DateTimeValue): string {
  const parts = partsFromValue(range, value);
  return `${parts.date} ${parts.time}`;
}

export function timeValueFromString(range: TimeRange, time: string): TimeValue {
  const match = /^(\d{2}):(\d{2})$/.exec(time || '');
  const hour = match ? Number(match[1]) : 0;
  const minute = match ? Number(match[2]) : 0;
  return [clampIndex(hour, range[0].length), clampIndex(minute, range[1].length)];
}

export function timeStringFromValue(range: TimeRange, value: TimeValue): string {
  const hour = range[0][clampIndex(value[0], range[0].length)] || '00';
  const minute = range[1][clampIndex(value[1], range[1].length)] || '00';
  return `${hour}:${minute}`;
}

export function formatTimeDisplay(range: TimeRange, value: TimeValue): string {
  return timeStringFromValue(range, value);
}

function encodeDateTime(value: DateTimeValue): number {
  return value[0] * 24 * 60 + value[1] * 60 + value[2];
}

function encodeTime(value: TimeValue): number {
  return value[0] * 60 + value[1];
}

export function isDateTimeEarlier(left: DateTimeValue, right: DateTimeValue): boolean {
  return encodeDateTime(left) < encodeDateTime(right);
}

/** If end is earlier than start, clamp end back to start. */
export function validateEndDateTime(start: DateTimeValue, end: DateTimeValue): DateTimeValue {
  return isDateTimeEarlier(end, start) ? ([...start] as DateTimeValue) : end;
}

export function validateEndTimeOnly(start: TimeValue, end: TimeValue): TimeValue {
  return encodeTime(end) < encodeTime(start) ? ([...start] as TimeValue) : end;
}

export function compareDateTime(range: DateTimeRange, a: DateTimeValue, b: DateTimeValue): number {
  void range;
  return encodeDateTime(a) - encodeDateTime(b);
}
