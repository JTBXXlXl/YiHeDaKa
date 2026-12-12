import { request, AppError } from './http';

export type CalendarDayStatus = 'NO_REQUIREMENT' | 'INCOMPLETE' | 'COMPLETED';

export interface CalendarDay {
  date: string;
  status: CalendarDayStatus;
  submissionCount: number;
}

export interface MonthSummary {
  requiredDays: number;
  completedDays: number;
  completionRate: number;
  submissionCount: number;
  maxStreak: number;
}

export interface MonthCalendar {
  year: number;
  month: number;
  days: CalendarDay[];
  summary: MonthSummary;
}

export interface YearMonthSummary extends MonthSummary {
  month: number;
}

export interface YearOverview {
  year: number;
  months: YearMonthSummary[];
  summary: MonthSummary;
  activeMonths: number;
}

export interface CalendarCell {
  key: string;
  date: string;
  day: number | '';
  status: CalendarDayStatus | 'EMPTY';
  statusClass: string;
  submissionCount: number;
  selectable: boolean;
}

const WEEKDAY_LABELS = ['日', '一', '二', '三', '四', '五', '六'] as const;

export const CALENDAR_STATUS_LABELS: Record<CalendarDayStatus, string> = {
  NO_REQUIREMENT: '无需完成',
  INCOMPLETE: '未完成',
  COMPLETED: '已完成',
};

function qs(params: Record<string, string | number | undefined>): string {
  const parts: string[] = [];
  Object.keys(params).forEach((key) => {
    const value = params[key];
    if (value === undefined || value === '') return;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  });
  return parts.length ? `?${parts.join('&')}` : '';
}

export function validateYear(year: number): string {
  if (!Number.isInteger(year) || year < 1900 || year > 2100) return '年份无效';
  return '';
}

export function validateYearMonth(year: number, month: number): string {
  const yearError = validateYear(year);
  if (yearError) return yearError;
  if (!Number.isInteger(month) || month < 1 || month > 12) return '月份无效';
  return '';
}

export function shiftYearMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const index = year * 12 + (month - 1) + delta;
  const nextYear = Math.floor(index / 12);
  const nextMonth = (index % 12) + 1;
  return { year: nextYear, month: nextMonth };
}

export function shiftYear(year: number, delta: number): number {
  return year + delta;
}

export function formatYearMonth(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

/** Prefer current year when listed; otherwise newest available. Empty list means no misleading year. */
export function pickDefaultYear(availableYears: number[], preferredYear?: number): number | null {
  const years = [...new Set(availableYears.filter((year) => Number.isInteger(year)))].sort((a, b) => b - a);
  if (!years.length) return null;
  if (preferredYear && years.includes(preferredYear)) return preferredYear;
  return years[0];
}

export function yearHasSignal(summary: MonthSummary, activeMonths = 0): boolean {
  return (
    summary.requiredDays > 0 ||
    summary.completedDays > 0 ||
    summary.submissionCount > 0 ||
    activeMonths > 0
  );
}

export function formatCompletionRate(rate: number): string {
  if (!Number.isFinite(rate)) return '—';
  return `${(Math.max(0, rate) * 100).toFixed(2)}%`;
}

export function calendarStatusClass(status: CalendarDayStatus | 'EMPTY'): string {
  if (status === 'COMPLETED') return 'day--completed';
  if (status === 'INCOMPLETE') return 'day--incomplete';
  if (status === 'NO_REQUIREMENT') return 'day--none';
  return 'day--empty';
}

export function summarizeMonthMetrics(summary: MonthSummary): Array<{ key: string; label: string; value: string }> {
  return [
    { key: 'completed', label: '完成天数', value: String(summary.completedDays) },
    { key: 'required', label: '应完成', value: String(summary.requiredDays) },
    { key: 'rate', label: '完成率', value: formatCompletionRate(summary.completionRate) },
    { key: 'submissions', label: '提交次数', value: String(summary.submissionCount) },
    { key: 'streak', label: '最长连续', value: String(summary.maxStreak) },
  ];
}

export function summarizeYearMetrics(
  summary: MonthSummary,
  activeMonths: number,
): Array<{ key: string; label: string; value: string }> {
  return [
    { key: 'completed', label: '完成天数', value: String(summary.completedDays) },
    { key: 'required', label: '应完成', value: String(summary.requiredDays) },
    { key: 'rate', label: '完成率', value: formatCompletionRate(summary.completionRate) },
    { key: 'submissions', label: '提交次数', value: String(summary.submissionCount) },
    { key: 'active', label: '活跃月份', value: String(activeMonths) },
    { key: 'streak', label: '最长连续', value: String(summary.maxStreak) },
  ];
}

export interface YearMonthCard {
  month: number;
  label: string;
  completedDays: number;
  submissionCount: number;
  requiredDays: number;
  completionRateLabel: string;
  toneClass: string;
  selectable: boolean;
}

/** Always 12 cards; zero months stay visible but marked inactive so empty years are not oversold. */
export function buildYearMonthCards(months: YearMonthSummary[]): YearMonthCard[] {
  const byMonth = new Map(months.map((item) => [item.month, item]));
  return Array.from({ length: 12 }, (_, index) => {
    const month = index + 1;
    const row = byMonth.get(month) || {
      month,
      requiredDays: 0,
      completedDays: 0,
      completionRate: 0,
      submissionCount: 0,
      maxStreak: 0,
    };
    const active = row.completedDays > 0 || row.submissionCount > 0 || row.requiredDays > 0;
    return {
      month,
      label: `${month}月`,
      completedDays: row.completedDays,
      submissionCount: row.submissionCount,
      requiredDays: row.requiredDays,
      completionRateLabel: formatCompletionRate(row.completionRate),
      toneClass: row.completedDays > 0 ? 'month--active' : active ? 'month--muted' : 'month--empty',
      selectable: true,
    };
  });
}

/** Build a Sun-first calendar grid; pads leading/trailing empty cells to full weeks. */
export function buildMonthGrid(year: number, month: number, days: CalendarDay[]): CalendarCell[] {
  const byDate = new Map(days.map((day) => [day.date, day]));
  const first = new Date(year, month - 1, 1);
  const daysInMonth = new Date(year, month, 0).getDate();
  const lead = first.getDay();
  const cells: CalendarCell[] = [];

  for (let i = 0; i < lead; i += 1) {
    cells.push({
      key: `e-${i}`,
      date: '',
      day: '',
      status: 'EMPTY',
      statusClass: calendarStatusClass('EMPTY'),
      submissionCount: 0,
      selectable: false,
    });
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const row = byDate.get(date);
    const status = row?.status || 'NO_REQUIREMENT';
    cells.push({
      key: date,
      date,
      day,
      status,
      statusClass: calendarStatusClass(status),
      submissionCount: row?.submissionCount || 0,
      selectable: true,
    });
  }

  while (cells.length % 7 !== 0) {
    const i = cells.length;
    cells.push({
      key: `t-${i}`,
      date: '',
      day: '',
      status: 'EMPTY',
      statusClass: calendarStatusClass('EMPTY'),
      submissionCount: 0,
      selectable: false,
    });
  }

  return cells;
}

export function weekdayLabels(): string[] {
  return [...WEEKDAY_LABELS];
}

export function mapStatisticsError(error: unknown): string {
  if (!(error instanceof AppError)) return '加载统计失败，请重试';
  if (error.code === 'RESOURCE_NOT_FOUND') return '活动不存在或无权查看';
  if (error.code === 'VALIDATION_FAILED') return error.message || '统计参数无效';
  if (error.code === 'TIMEOUT' || error.code === 'NETWORK_ERROR') return error.message;
  return error.message || '加载统计失败，请重试';
}

export const statisticsService = {
  monthCalendar: (year: number, month: number, activityId?: string) =>
    request<MonthCalendar>({
      path: `/statistics/calendar/month${qs({ year, month, activityId })}`,
      showErrorToast: false,
    }),

  year: (year: number, activityId?: string) =>
    request<YearOverview>({
      path: `/statistics/year${qs({ year, activityId })}`,
      showErrorToast: false,
    }),

  years: (activityId?: string) =>
    request<{ years: number[] }>({
      path: `/statistics/years${qs({ activityId })}`,
      showErrorToast: false,
    }),
};
