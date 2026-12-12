import { request, AppError } from './http';
import type { Group } from './groups';
import {
  canViewGroupLeaderboard,
  formatPeriodLabel,
  shanghaiCalendarDate,
  toIsoWeekPeriod,
  toMonthPeriod,
} from './leaderboard';

export type CompletionLeaderboardScope = 'TASK' | 'PLAN' | 'GROUP';
export type CompletionLeaderboardMetric =
  | 'VALID_SUBMISSION_COUNT'
  | 'COMPLETED_DAYS'
  | 'CURRENT_STREAK';
export type CompletionLeaderboardPeriod = 'DAY' | 'WEEK' | 'MONTH' | 'ALL';

export const COMPLETION_LEADERBOARD_METRICS: readonly CompletionLeaderboardMetric[] = [
  'VALID_SUBMISSION_COUNT',
  'COMPLETED_DAYS',
  'CURRENT_STREAK',
] as const;

export const COMPLETION_LEADERBOARD_SCOPES: readonly CompletionLeaderboardScope[] = [
  'GROUP',
  'PLAN',
  'TASK',
] as const;

export const COMPLETION_LEADERBOARD_PERIODS: readonly CompletionLeaderboardPeriod[] = [
  'WEEK',
  'MONTH',
  'ALL',
] as const;

export const COMPLETION_LEADERBOARD_METRIC_VERSION = 2;

export interface CompletionLeaderboardEntry {
  rank: number;
  userId: string;
  nickname: string | null;
  avatarUrl: string | null;
  value: number;
  achievedAt: string | null;
  tied: boolean;
}

export interface CompletionLeaderboardPage {
  metricVersion: number;
  scopeType: CompletionLeaderboardScope | string;
  scopeId: string;
  metric: CompletionLeaderboardMetric | string;
  periodType: CompletionLeaderboardPeriod | string;
  period: string | null;
  requestedRuleVersion: number | null;
  ruleVersions: number[];
  items: CompletionLeaderboardEntry[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CompletionLeaderboardQuery {
  scopeType: CompletionLeaderboardScope;
  scopeId?: string;
  metric: CompletionLeaderboardMetric;
  periodType: CompletionLeaderboardPeriod;
  period?: string;
  ruleVersion?: number;
  page?: number;
  pageSize?: number;
}

export const completionLeaderboardCopy = {
  title: '圈内排行',
  eyebrow: '圈子排行',
  subtitle: '统计每位成员在圈子内完成任务的有效打卡次数；仅展示总榜。',
  m10Hint: '',
  metricSubmission: '打卡次数',
  metricCompleted: '累计完成',
  metricStreak: '连续完成',
  scopeGroup: '圈子',
  scopePlan: '计划',
  scopeTask: '任务',
  periodWeek: '周榜',
  periodMonth: '月榜',
  periodAll: '总榜',
  submissionSubtitle: '圈子内有效打卡次数累计；同日多次提交分别计次。',
  completedSubtitle: '按有榜资格的完成日累计；不含未配置圈规则时的圈子累计。',
  streakSubtitle: '按要求日连续；无要求日不打断。周/月为周期内连续。',
  empty: '圈子里还没有打卡记录',
  emptyRule: '圈子完成规则未配置或未覆盖本周期，累计/连续暂不可用',
  needScope: '请先选择任务或计划',
  forbidden: '仅圈成员可查看圈内排行',
  dissolved: '圈子已解散，排行暂不可用',
  notFound: '圈子或范围不存在，或无权访问',
  conflict: '连续榜事实尚未校准，请稍后重试',
  unavailable: '圈内排行暂不可用，请稍后重试',
  unitTimes: '次',
  unitDays: '天',
  myMissing: '我的位置不在本页（可翻页查找）',
} as const;

export { canViewGroupLeaderboard, toIsoWeekPeriod, toMonthPeriod, formatPeriodLabel };

export function isCompletionLeaderboardMetric(
  metric: string,
): metric is CompletionLeaderboardMetric {
  return (COMPLETION_LEADERBOARD_METRICS as readonly string[]).includes(metric);
}

export function isCompletionLeaderboardScope(scope: string): scope is CompletionLeaderboardScope {
  return (COMPLETION_LEADERBOARD_SCOPES as readonly string[]).includes(scope);
}

export function isCompletionLeaderboardPeriod(
  period: string,
): period is CompletionLeaderboardPeriod {
  return (COMPLETION_LEADERBOARD_PERIODS as readonly string[]).includes(period) || period === 'DAY';
}

export function metricLabel(metric: CompletionLeaderboardMetric | string): string {
  if (metric === 'VALID_SUBMISSION_COUNT') return completionLeaderboardCopy.metricSubmission;
  if (metric === 'COMPLETED_DAYS') return completionLeaderboardCopy.metricCompleted;
  if (metric === 'CURRENT_STREAK') return completionLeaderboardCopy.metricStreak;
  return metric;
}

export function scopeLabel(scope: CompletionLeaderboardScope | string): string {
  if (scope === 'GROUP') return completionLeaderboardCopy.scopeGroup;
  if (scope === 'PLAN') return completionLeaderboardCopy.scopePlan;
  if (scope === 'TASK') return completionLeaderboardCopy.scopeTask;
  return scope;
}

export function metricSubtitle(metric: CompletionLeaderboardMetric | string): string {
  if (metric === 'COMPLETED_DAYS') return completionLeaderboardCopy.completedSubtitle;
  if (metric === 'CURRENT_STREAK') return completionLeaderboardCopy.streakSubtitle;
  return completionLeaderboardCopy.submissionSubtitle;
}

export function periodValueForType(
  periodType: CompletionLeaderboardPeriod,
  date = new Date(),
): string | undefined {
  if (periodType === 'ALL') return undefined;
  if (periodType === 'MONTH') return toMonthPeriod(date);
  if (periodType === 'DAY') {
    const { year, month, day } = shanghaiCalendarDate(date);
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  return toIsoWeekPeriod(date);
}

export function formatCompletionPeriodLabel(
  periodType: CompletionLeaderboardPeriod | string,
  period?: string | null,
): string {
  if (periodType === 'ALL') return '累计';
  if (!period) return '';
  if (periodType === 'WEEK' || periodType === 'MONTH') {
    return formatPeriodLabel(periodType, period);
  }
  return period;
}

export function formatCompletionLeaderboardValue(
  metric: CompletionLeaderboardMetric | string,
  value: number | string | null | undefined,
): string {
  const n = typeof value === 'number' ? value : Number(value);
  const safe = Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
  if (metric === 'VALID_SUBMISSION_COUNT') {
    return `${safe} ${completionLeaderboardCopy.unitTimes}`;
  }
  return `${safe} ${completionLeaderboardCopy.unitDays}`;
}

export function validateCompletionLeaderboardQuery(query: CompletionLeaderboardQuery): string {
  if (!isCompletionLeaderboardScope(query.scopeType)) return '范围无效';
  if (!isCompletionLeaderboardMetric(query.metric)) return '指标无效';
  if (!isCompletionLeaderboardPeriod(query.periodType)) return '周期无效';
  if (query.scopeType !== 'GROUP' && !query.scopeId) return completionLeaderboardCopy.needScope;
  if (query.periodType === 'ALL' && query.period) return '累计榜不需要 period';
  if (query.periodType !== 'ALL' && !query.period) return '请选择周期';
  return '';
}

/** GROUP + 累计/连续 在规则未覆盖时由服务端拒绝；次数始终可查。 */
export function groupMetricNeedsRule(metric: CompletionLeaderboardMetric | string): boolean {
  return metric === 'COMPLETED_DAYS' || metric === 'CURRENT_STREAK';
}

export function findMyEntry(
  items: CompletionLeaderboardEntry[] | undefined | null,
  selfId?: string | null,
): CompletionLeaderboardEntry | null {
  if (!selfId || !items?.length) return null;
  return items.find((item) => item.userId === selfId) || null;
}

export function mapCompletionLeaderboardError(
  error: unknown,
  context?: { groupDissolved?: boolean; metric?: string; scopeType?: string },
): string {
  if (context?.groupDissolved) return completionLeaderboardCopy.dissolved;
  if (error instanceof AppError) {
    if (error.code === 'FORBIDDEN') {
      return /解散|DISSOLVED/i.test(error.message || '')
        ? completionLeaderboardCopy.dissolved
        : completionLeaderboardCopy.forbidden;
    }
    if (error.code === 'RESOURCE_NOT_FOUND') return completionLeaderboardCopy.notFound;
    if (error.code === 'CONFLICT') return completionLeaderboardCopy.conflict;
    if (error.code === 'VALIDATION_FAILED') {
      if (
        context?.scopeType === 'GROUP' &&
        groupMetricNeedsRule(context.metric || '')
      ) {
        return completionLeaderboardCopy.emptyRule;
      }
      return error.message || '排行榜参数无效';
    }
    if (error.code === 'TIMEOUT' || error.code === 'NETWORK_ERROR') return error.message;
    return error.message || completionLeaderboardCopy.unavailable;
  }
  return completionLeaderboardCopy.unavailable;
}

function qs(query: CompletionLeaderboardQuery): string {
  const parts = [
    `scopeType=${encodeURIComponent(query.scopeType)}`,
    `metric=${encodeURIComponent(query.metric)}`,
    `periodType=${encodeURIComponent(query.periodType)}`,
    `page=${query.page || 1}`,
    `pageSize=${query.pageSize || 20}`,
  ];
  if (query.scopeId) parts.push(`scopeId=${encodeURIComponent(query.scopeId)}`);
  if (query.periodType !== 'ALL' && query.period) {
    parts.push(`period=${encodeURIComponent(query.period)}`);
  }
  if (query.ruleVersion) parts.push(`ruleVersion=${query.ruleVersion}`);
  return `?${parts.join('&')}`;
}

export const completionLeaderboardService = {
  list: (groupId: string, query: CompletionLeaderboardQuery) => {
    const invalid = validateCompletionLeaderboardQuery(query);
    if (invalid) return Promise.reject(new AppError(invalid, 'VALIDATION_FAILED'));
    return request<CompletionLeaderboardPage>({
      path: `/groups/${encodeURIComponent(groupId)}/completion-leaderboard${qs(query)}`,
      showErrorToast: false,
    });
  },
  publicList: (groupId: string, query: CompletionLeaderboardQuery) => {
    const invalid = validateCompletionLeaderboardQuery(query);
    if (invalid || query.scopeType !== 'GROUP') return Promise.reject(new AppError(invalid || '范围无效', 'VALIDATION_FAILED'));
    return request<CompletionLeaderboardPage>({
      path: `/groups/discover/${encodeURIComponent(groupId)}/completion-leaderboard${qs(query)}`,
      showErrorToast: false,
      skipAuthRefresh: true,
    });
  },
};

/** Keep Group type import used for canView re-exports documentation. */
export type CompletionLeaderboardGroup = Pick<Group, 'myRole' | 'status' | 'myMemberStatus'>;
