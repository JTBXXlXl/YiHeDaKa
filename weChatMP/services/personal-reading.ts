import { request, AppError } from './http';
import {
  formatPeriodLabel,
  shiftIsoWeek,
  shiftMonth,
  toIsoWeekPeriod,
  toMonthPeriod,
  type LeaderboardMetric,
  type LeaderboardPeriodType,
} from './leaderboard';

/**
 * M10-FE-02：个人周/月阅读统计 + 全站用户榜。
 * 契约：backend/docs/personal-reading-contract.md / M10-PM-02。
 * 与圈子榜（M10-SLICE / M10-FE-01）作用域分离，不可混用结果。
 */

export type GlobalLeaderboardMetric = LeaderboardMetric;

export interface PersonalReadingStat {
  periodType: LeaderboardPeriodType;
  period: string;
  metricVersion: number;
  completedDays: number;
  leaderboardCompletedDays: number;
  bookCount: number;
  recordingCount: number;
  recordingDurationMs: string;
}

export interface GlobalParticipation {
  enabled: boolean;
}

export interface GlobalLeaderboardEntry {
  rank: number;
  userId: string;
  nickname: string | null;
  avatarUrl: string | null;
  /** RECORDING_DURATION 为十进制毫秒字符串，其余为 number */
  value: number | string;
  secondaryValue?: number | null;
  tied: boolean;
}

export interface GlobalLeaderboardPage {
  scope: 'GLOBAL';
  metric: GlobalLeaderboardMetric;
  metricVersion: number;
  periodType: LeaderboardPeriodType;
  period: string;
  items: GlobalLeaderboardEntry[];
  total: number;
  page: number;
  pageSize: number;
}

export interface GlobalLeaderboardQuery {
  metric: GlobalLeaderboardMetric;
  period: string;
  page?: number;
  pageSize?: number;
}

export const GLOBAL_METRICS: readonly GlobalLeaderboardMetric[] = [
  'WEEKLY_CHECKIN',
  'MONTHLY_CHECKIN',
  'BOOK_COUNT',
  'RECORDING_COUNT',
  'RECORDING_DURATION',
] as const;

/** UI 主维：完成日按周/月拆成两个 metric；其余 metric 共用周/月 period。 */
export type GlobalMetricTab = 'COMPLETED_DAYS' | 'BOOK_COUNT' | 'RECORDING_COUNT' | 'RECORDING_DURATION';

export const personalReadingCopy = {
  statsTitle: '阅读统计',
  statsSubtitle: '统计你参与的个人与圈子打卡活动；同日跨活动只计 1 个完成日。',
  statsScope: '个人统计',
  globalTitle: '全站用户榜',
  globalSubtitle: '登录用户可浏览；参与后才会出现在名次中。',
  globalScope: '全站用户榜',
  groupScopeHint: '圈子完成日榜请从圈子详情进入，与本页作用域不同。',
  emptyWeek: '本周还没有阅读记录',
  emptyMonth: '本月还没有阅读记录',
  emptyBoard: '本周期暂无人上榜',
  optInHint: '开启后，你的昵称、头像与榜单指标将对其他登录用户可见。',
  optedOutHint: '你未参与全站榜，仍可浏览公开榜单，但不会出现在名次中。',
  unavailable: '暂时无法加载，请稍后重试',
  unauthorized: '请先登录后查看',
};

export function isGlobalMetric(metric: string): metric is GlobalLeaderboardMetric {
  return (GLOBAL_METRICS as readonly string[]).includes(metric);
}

export function metricForGlobalTab(
  tab: GlobalMetricTab,
  periodType: LeaderboardPeriodType,
): GlobalLeaderboardMetric {
  if (tab === 'COMPLETED_DAYS') {
    return periodType === 'WEEK' ? 'WEEKLY_CHECKIN' : 'MONTHLY_CHECKIN';
  }
  return tab;
}

export function tabForGlobalMetric(metric: GlobalLeaderboardMetric): GlobalMetricTab {
  if (metric === 'WEEKLY_CHECKIN' || metric === 'MONTHLY_CHECKIN') return 'COMPLETED_DAYS';
  return metric;
}

export function periodForMetric(
  metric: GlobalLeaderboardMetric,
  periodType: LeaderboardPeriodType,
  currentPeriod: string,
): string {
  if (metric === 'WEEKLY_CHECKIN') return toIsoWeekPeriod();
  if (metric === 'MONTHLY_CHECKIN') return toMonthPeriod();
  if (periodType === 'WEEK') {
    return /^(\d{4})-W(\d{2})$/.test(currentPeriod) ? currentPeriod : toIsoWeekPeriod();
  }
  return /^(\d{4})-(\d{2})$/.test(currentPeriod) ? currentPeriod : toMonthPeriod();
}

export function shiftPeriod(periodType: LeaderboardPeriodType, period: string, delta: number): string {
  return periodType === 'WEEK' ? shiftIsoWeek(period, delta) : shiftMonth(period, delta);
}

export function formatDurationMs(ms: string | number | null | undefined): string {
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

export function formatGlobalValue(metric: GlobalLeaderboardMetric, value: number | string): string {
  if (metric === 'WEEKLY_CHECKIN' || metric === 'MONTHLY_CHECKIN') {
    const n = typeof value === 'number' ? value : Number(value);
    return `${Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0} 天`;
  }
  if (metric === 'BOOK_COUNT') {
    const n = typeof value === 'number' ? value : Number(value);
    return `${Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0} 本`;
  }
  if (metric === 'RECORDING_COUNT') {
    const n = typeof value === 'number' ? value : Number(value);
    return `${Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0} 条`;
  }
  return formatDurationMs(value);
}

export function emptyBoardCopy(periodType: LeaderboardPeriodType): string {
  return periodType === 'WEEK' ? personalReadingCopy.emptyWeek : personalReadingCopy.emptyMonth;
}

export function mapPersonalReadingError(error: unknown): string {
  if (error instanceof AppError) {
    if (error.code === 'SESSION_INVALID' || error.code === 'UNAUTHORIZED') {
      return personalReadingCopy.unauthorized;
    }
    if (error.code === 'TIMEOUT' || error.code === 'NETWORK_ERROR') return error.message;
    if (error.code === 'VALIDATION_FAILED') return error.message || '周期或指标无效';
    return error.message || personalReadingCopy.unavailable;
  }
  return personalReadingCopy.unavailable;
}

function boardQs(query: GlobalLeaderboardQuery): string {
  return `?metric=${encodeURIComponent(query.metric)}&period=${encodeURIComponent(query.period)}&page=${query.page || 1}&pageSize=${query.pageSize || 20}`;
}

export const personalReadingService = {
  getStat: (period: string) =>
    request<PersonalReadingStat>({
      path: `/statistics/reading?period=${encodeURIComponent(period)}`,
      showErrorToast: false,
    }),

  getParticipation: () =>
    request<GlobalParticipation>({
      path: '/leaderboards/global/participation',
      showErrorToast: false,
    }),

  setParticipation: (enabled: boolean) =>
    request<GlobalParticipation, { enabled: boolean }>({
      path: '/leaderboards/global/participation',
      method: 'PUT',
      data: { enabled },
      showErrorToast: false,
    }),

  listGlobal: (query: GlobalLeaderboardQuery) => {
    if (!isGlobalMetric(query.metric)) {
      return Promise.reject(new AppError('不支持的排行指标', 'VALIDATION_FAILED'));
    }
    if (query.metric === 'WEEKLY_CHECKIN' && !/^(\d{4})-W(\d{2})$/.test(query.period)) {
      return Promise.reject(new AppError('周完成日仅支持 YYYY-Www', 'VALIDATION_FAILED'));
    }
    if (query.metric === 'MONTHLY_CHECKIN' && !/^(\d{4})-(\d{2})$/.test(query.period)) {
      return Promise.reject(new AppError('月完成日仅支持 YYYY-MM', 'VALIDATION_FAILED'));
    }
    return request<GlobalLeaderboardPage>({
      path: `/leaderboards/global${boardQs(query)}`,
      showErrorToast: false,
    });
  },
};

export {
  formatPeriodLabel,
  toIsoWeekPeriod,
  toMonthPeriod,
};
