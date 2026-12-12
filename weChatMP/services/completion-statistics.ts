import { request, AppError } from './http';
import { canManageGroup, type Group } from './groups';
import { validateSummaryRange, defaultSummaryRange } from './summary';

export type CompletionStatsScope = 'GROUP' | 'TASK' | 'PLAN';
export type CompletionStatsPeriod = 'DAY' | 'WEEK' | 'MONTH' | 'CUSTOM';

export interface CompletionStatsBucket {
  from: string;
  to: string;
  memberCount: number;
  requiredMemberDays: number | null;
  completedMemberDays: number | null;
  completionRate: number | null;
  validSubmissionCount: number;
  eligibleSubmissionCount: number;
}

export interface CompletionStatsPage {
  scopeType: CompletionStatsScope | string;
  scopeId: string;
  periodType: CompletionStatsPeriod | string;
  memberCount: number;
  completionConfigured: boolean;
  totals: CompletionStatsBucket;
  items: CompletionStatsBucket[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CompletionStatsQuery {
  scopeType: CompletionStatsScope;
  scopeId?: string;
  periodType: CompletionStatsPeriod;
  from: string;
  to: string;
  memberId?: string;
  categoryId?: string;
  page?: number;
  pageSize?: number;
}

export const completionStatsCopy = {
  title: '完成统计',
  subtitle: '按完成事实聚合应打卡/实打卡/次数与完成率；与活动汇总口径不同。',
  empty: '当前筛选下暂无统计桶',
  ruleOff: '本区间未启用圈子完成规则，完成日与完成率暂不可用；次数仍可查看。',
  forbidden: '仅圈主可查看完成统计',
  dissolved: '圈子已解散，统计不可用',
  notFound: '圈子不存在或无权访问',
  conflict: '统计事实尚未校准，请稍后重试',
  needScope: '请先选择任务或计划',
  unavailable: '统计暂不可用，请稍后重试',
} as const;

export function canViewCompletionStats(group: Pick<Group, 'myRole' | 'status'>): boolean {
  return canManageGroup(group as Group) && group.status !== 'DISSOLVED';
}

export function validateCompletionStatsQuery(query: CompletionStatsQuery): string {
  const rangeError = validateSummaryRange(query.from, query.to);
  if (rangeError) return rangeError;
  if (!['GROUP', 'TASK', 'PLAN'].includes(query.scopeType)) return '范围无效';
  if (!['DAY', 'WEEK', 'MONTH', 'CUSTOM'].includes(query.periodType)) return '周期无效';
  if (query.scopeType !== 'GROUP' && !query.scopeId) return completionStatsCopy.needScope;
  return '';
}

export function formatStatsRate(rate: number | null | undefined): string {
  if (rate == null || !Number.isFinite(rate)) return '—';
  return `${(rate * 100).toFixed(1)}%`;
}

export function formatStatsCount(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return String(Math.max(0, Math.floor(value)));
}

export function periodLabel(periodType: CompletionStatsPeriod | string): string {
  if (periodType === 'DAY') return '按日';
  if (periodType === 'WEEK') return '按周';
  if (periodType === 'MONTH') return '按月';
  if (periodType === 'CUSTOM') return '整段';
  return periodType;
}

export function scopeLabel(scopeType: CompletionStatsScope | string): string {
  if (scopeType === 'GROUP') return '圈子';
  if (scopeType === 'PLAN') return '计划';
  if (scopeType === 'TASK') return '任务';
  return scopeType;
}

export function mapCompletionStatsError(error: unknown, context?: { dissolved?: boolean }): string {
  if (context?.dissolved) return completionStatsCopy.dissolved;
  if (!(error instanceof AppError)) return completionStatsCopy.unavailable;
  if (error.code === 'FORBIDDEN') return completionStatsCopy.forbidden;
  if (error.code === 'RESOURCE_NOT_FOUND') return completionStatsCopy.notFound;
  if (error.code === 'CONFLICT') return completionStatsCopy.conflict;
  if (error.code === 'VALIDATION_FAILED') return error.message || '统计参数无效';
  if (error.code === 'TIMEOUT' || error.code === 'NETWORK_ERROR') return error.message;
  return error.message || completionStatsCopy.unavailable;
}

function qs(query: CompletionStatsQuery): string {
  const parts = [
    `scopeType=${encodeURIComponent(query.scopeType)}`,
    `periodType=${encodeURIComponent(query.periodType)}`,
    `from=${encodeURIComponent(query.from)}`,
    `to=${encodeURIComponent(query.to)}`,
    `page=${query.page || 1}`,
    `pageSize=${query.pageSize || 50}`,
  ];
  if (query.scopeType !== 'GROUP' && query.scopeId) {
    parts.push(`scopeId=${encodeURIComponent(query.scopeId)}`);
  }
  if (query.memberId) parts.push(`memberId=${encodeURIComponent(query.memberId)}`);
  if (query.categoryId) parts.push(`categoryId=${encodeURIComponent(query.categoryId)}`);
  return `?${parts.join('&')}`;
}

export const completionStatisticsService = {
  query: (groupId: string, query: CompletionStatsQuery) => {
    const invalid = validateCompletionStatsQuery(query);
    if (invalid) return Promise.reject(new AppError(invalid, 'VALIDATION_FAILED'));
    return request<CompletionStatsPage>({
      path: `/groups/${encodeURIComponent(groupId)}/completion-statistics${qs(query)}`,
      showErrorToast: false,
    });
  },
};

export { defaultSummaryRange, validateSummaryRange };
