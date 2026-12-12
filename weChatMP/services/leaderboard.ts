import { request, AppError } from './http';
import type { Group } from './groups';

/**
 * M10-FE-01：圈子五维排行（承接 M10-SLICE-01 完成日简版）。
 * 契约：backend/docs/group-leaderboard-contract.md（M10-BE-03）
 *   GET /groups/:groupId/leaderboards
 *     ?metric=WEEKLY_CHECKIN|MONTHLY_CHECKIN|BOOK_COUNT|RECORDING_COUNT|RECORDING_DURATION
 *     &period=YYYY-Www|YYYY-MM&page=&pageSize=
 * RECORDING_DURATION.value 为十进制毫秒字符串。
 */
export type SliceLeaderboardMetric = 'WEEKLY_CHECKIN' | 'MONTHLY_CHECKIN';
export type LeaderboardPeriodType = 'WEEK' | 'MONTH';

export type LeaderboardMetric =
  | SliceLeaderboardMetric
  | 'BOOK_COUNT'
  | 'RECORDING_COUNT'
  | 'RECORDING_DURATION';

/** UI 主维：完成日按周/月拆成两个 API metric；其余 metric 共用周/月 period。 */
export type GroupLeaderboardMetricTab =
  | 'COMPLETED_DAYS'
  | 'BOOK_COUNT'
  | 'RECORDING_COUNT'
  | 'RECORDING_DURATION';

export const SLICE_METRICS: readonly SliceLeaderboardMetric[] = [
  'WEEKLY_CHECKIN',
  'MONTHLY_CHECKIN',
] as const;

export const GROUP_LEADERBOARD_METRICS: readonly LeaderboardMetric[] = [
  'WEEKLY_CHECKIN',
  'MONTHLY_CHECKIN',
  'BOOK_COUNT',
  'RECORDING_COUNT',
  'RECORDING_DURATION',
] as const;

export const LEADERBOARD_METRIC_VERSION_HINT = 1;

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  nickname: string | null;
  avatarUrl: string | null;
  /** RECORDING_DURATION 为毫秒十进制字符串，其余为 number */
  value: number | string;
  secondaryValue?: number | null;
  tied: boolean;
}

export interface LeaderboardPage {
  metric: LeaderboardMetric;
  metricVersion: number;
  periodType: LeaderboardPeriodType;
  period: string;
  periodLabel?: string | null;
  items: LeaderboardEntry[];
  total: number;
  page: number;
  pageSize: number;
}

export interface LeaderboardQuery {
  metric: LeaderboardMetric;
  period: string;
  page?: number;
  pageSize?: number;
}

export const leaderboardCopy = {
  title: '圈子排行',
  subtitle: '仅统计本圈子打卡活动；与全站用户榜作用域不同。',
  scopeHint: '全站榜请从首页或「我的」进入。',
  completedDaysSubtitle: '有效完成日；同日多次提交只计 1 天。',
  bookCountSubtitle: '本周期去重书本数（圈子活动投影）。',
  recordingCountSubtitle: '本周期有效录音条数。',
  recordingDurationSubtitle: '本周期录音总时长。',
  emptyWeek: '本周还没有排行记录',
  emptyMonth: '本月还没有排行记录',
  emptyCompletedWeek: '本周还没有完成日记录',
  emptyCompletedMonth: '本月还没有完成日记录',
  emptyBooks: '本周期还没有书本记录',
  emptyRecordings: '本周期还没有录音记录',
  emptyDuration: '本周期还没有录音时长',
  soleHint: '目前只有你上榜，继续打卡邀请伙伴吧',
  forbidden: '仅圈成员可查看排行榜',
  dissolved: '圈子已解散，排行榜不可用',
  notFound: '圈子不存在或无权访问',
  unavailable: '排行榜暂不可用，请稍后重试',
  unitDays: '天',
  unitBooks: '本',
  unitRecordings: '条',
} as const;

/** 前三名勋章：金 / 银 / 铜 */
export function rankMedalSrcOf(rank: number): string {
  if (rank === 1) return '/assets/icons/rank-medal-1.svg';
  if (rank === 2) return '/assets/icons/rank-medal-2.svg';
  if (rank === 3) return '/assets/icons/rank-medal-3.svg';
  return '';
}

export function rankTierClassOf(rank: number): string {
  if (rank === 1) return 'rank-tier-1';
  if (rank === 2) return 'rank-tier-2';
  if (rank === 3) return 'rank-tier-3';
  return '';
}

export function canViewGroupLeaderboard(
  group: Pick<Group, 'myRole' | 'status' | 'myMemberStatus'>,
): boolean {
  if (!group.myRole || group.status === 'DISSOLVED') return false;
  if (group.myMemberStatus && group.myMemberStatus !== 'ACTIVE') return false;
  return true;
}

export function isSliceMetric(metric: string): metric is SliceLeaderboardMetric {
  return (SLICE_METRICS as readonly string[]).includes(metric);
}

export function isGroupLeaderboardMetric(metric: string): metric is LeaderboardMetric {
  return (GROUP_LEADERBOARD_METRICS as readonly string[]).includes(metric);
}

export function metricForPeriodType(periodType: LeaderboardPeriodType): SliceLeaderboardMetric {
  return periodType === 'WEEK' ? 'WEEKLY_CHECKIN' : 'MONTHLY_CHECKIN';
}

export function periodTypeForMetric(metric: SliceLeaderboardMetric): LeaderboardPeriodType {
  return metric === 'WEEKLY_CHECKIN' ? 'WEEK' : 'MONTH';
}

export function metricForGroupTab(
  tab: GroupLeaderboardMetricTab,
  periodType: LeaderboardPeriodType,
): LeaderboardMetric {
  if (tab === 'COMPLETED_DAYS') return metricForPeriodType(periodType);
  return tab;
}

export function tabForGroupMetric(metric: LeaderboardMetric): GroupLeaderboardMetricTab {
  if (metric === 'WEEKLY_CHECKIN' || metric === 'MONTHLY_CHECKIN') return 'COMPLETED_DAYS';
  return metric;
}

export function subtitleForGroupTab(tab: GroupLeaderboardMetricTab): string {
  if (tab === 'BOOK_COUNT') return leaderboardCopy.bookCountSubtitle;
  if (tab === 'RECORDING_COUNT') return leaderboardCopy.recordingCountSubtitle;
  if (tab === 'RECORDING_DURATION') return leaderboardCopy.recordingDurationSubtitle;
  return leaderboardCopy.completedDaysSubtitle;
}

export function emptyLeaderboardCopy(
  periodType: LeaderboardPeriodType,
  tab: GroupLeaderboardMetricTab = 'COMPLETED_DAYS',
): string {
  if (tab === 'BOOK_COUNT') return leaderboardCopy.emptyBooks;
  if (tab === 'RECORDING_COUNT') return leaderboardCopy.emptyRecordings;
  if (tab === 'RECORDING_DURATION') return leaderboardCopy.emptyDuration;
  return periodType === 'WEEK'
    ? leaderboardCopy.emptyCompletedWeek
    : leaderboardCopy.emptyCompletedMonth;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 活动默认时区 Asia/Shanghai 日历日，避免设备本地时区与周/月键错位。 */
export function shanghaiCalendarDate(date = new Date()): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(date);
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value || 0);
  return { year: read('year'), month: read('month'), day: read('day') };
}

/** ISO week key `YYYY-Www`（周一为周起点；按上海日历日再换算）。 */
export function toIsoWeekPeriod(date = new Date()): string {
  const { year, month, day } = shanghaiCalendarDate(date);
  const d = new Date(Date.UTC(year, month - 1, day));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${pad2(weekNo)}`;
}

export function toMonthPeriod(date = new Date()): string {
  const { year, month } = shanghaiCalendarDate(date);
  return `${year}-${pad2(month)}`;
}

export function shiftIsoWeek(period: string, delta: number): string {
  const match = /^(\d{4})-W(\d{2})$/.exec(period);
  if (!match) return toIsoWeekPeriod();
  const year = Number(match[1]);
  const week = Number(match[2]);
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const day = jan4.getUTCDay() || 7;
  const thursday = new Date(jan4);
  thursday.setUTCDate(jan4.getUTCDate() - day + 1 + (week - 1) * 7 + 3);
  thursday.setUTCDate(thursday.getUTCDate() + delta * 7);
  return toIsoWeekPeriod(
    new Date(thursday.getUTCFullYear(), thursday.getUTCMonth(), thursday.getUTCDate()),
  );
}

export function shiftMonth(period: string, delta: number): string {
  const match = /^(\d{4})-(\d{2})$/.exec(period);
  if (!match) return toMonthPeriod();
  const year = Number(match[1]);
  const month = Number(match[2]);
  const d = new Date(year, month - 1 + delta, 1);
  return toMonthPeriod(d);
}

export function formatPeriodLabel(periodType: LeaderboardPeriodType, period: string): string {
  if (periodType === 'WEEK') {
    const match = /^(\d{4})-W(\d{2})$/.exec(period);
    if (!match) return period;
    return `${match[1]}年第${Number(match[2])}周`;
  }
  const match = /^(\d{4})-(\d{2})$/.exec(period);
  if (!match) return period;
  return `${match[1]}年${Number(match[2])}月`;
}

export function formatCompletedDaysValue(value: number | string): string {
  const n = typeof value === 'number' ? value : Number(value);
  const safe = Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
  return `${safe} ${leaderboardCopy.unitDays}`;
}

export function formatRecordingDurationMs(ms: string | number | null | undefined): string {
  const raw = typeof ms === 'number' ? String(Math.max(0, Math.floor(ms))) : String(ms || '0');
  if (!/^\d+$/.test(raw)) return '0 秒';
  const totalSec = Math.floor(Number(raw) / 1000);
  if (totalSec < 60) return `${totalSec} 秒`;
  const minutes = Math.floor(totalSec / 60);
  const seconds = totalSec % 60;
  if (minutes < 60) return seconds ? `${minutes} 分 ${seconds} 秒` : `${minutes} 分`;
  const hours = Math.floor(minutes / 60);
  const remMin = minutes % 60;
  return remMin ? `${hours} 小时 ${remMin} 分` : `${hours} 小时`;
}

export function formatLeaderboardValue(
  metric: LeaderboardMetric,
  value: number | string,
): string {
  if (metric === 'WEEKLY_CHECKIN' || metric === 'MONTHLY_CHECKIN') {
    return formatCompletedDaysValue(value);
  }
  if (metric === 'BOOK_COUNT') {
    const n = typeof value === 'number' ? value : Number(value);
    return `${Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0} ${leaderboardCopy.unitBooks}`;
  }
  if (metric === 'RECORDING_COUNT') {
    const n = typeof value === 'number' ? value : Number(value);
    return `${Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0} ${leaderboardCopy.unitRecordings}`;
  }
  return formatRecordingDurationMs(value);
}

export function mapLeaderboardError(
  error: unknown,
  context?: { groupDissolved?: boolean },
): string {
  if (context?.groupDissolved) return leaderboardCopy.dissolved;
  if (error instanceof AppError) {
    if (error.code === 'FORBIDDEN') {
      return /解散|DISSOLVED/i.test(error.message || '')
        ? leaderboardCopy.dissolved
        : leaderboardCopy.forbidden;
    }
    if (error.code === 'RESOURCE_NOT_FOUND') return leaderboardCopy.notFound;
    if (error.code === 'TIMEOUT' || error.code === 'NETWORK_ERROR') return error.message;
    if (error.code === 'VALIDATION_FAILED') return error.message || '周期或指标无效';
    return error.message || leaderboardCopy.unavailable;
  }
  return leaderboardCopy.unavailable;
}

function qs(query: LeaderboardQuery): string {
  const parts = [
    `metric=${encodeURIComponent(query.metric)}`,
    `period=${encodeURIComponent(query.period)}`,
    `page=${query.page || 1}`,
    `pageSize=${query.pageSize || 20}`,
  ];
  return `?${parts.join('&')}`;
}

export const leaderboardService = {
  list: (groupId: string, query: LeaderboardQuery) => {
    if (!isGroupLeaderboardMetric(query.metric)) {
      return Promise.reject(new AppError('不支持的排行指标', 'VALIDATION_FAILED'));
    }
    return request<LeaderboardPage>({
      path: `/groups/${encodeURIComponent(groupId)}/leaderboards${qs(query)}`,
      showErrorToast: false,
    });
  },
};
