import { request, AppError } from './http';

export type CompletionScope = 'TASK' | 'PLAN' | 'GROUP';

export type CompletionState =
  | 'NOT_CONFIGURED'
  | 'NOT_REQUIRED'
  | 'INCOMPLETE'
  | 'COMPLETED';

export interface CompletionStatus {
  scopeType: CompletionScope | string;
  scopeId: string;
  businessDate: string;
  state: CompletionState | string;
  ruleVersion: number | null;
  requiredTaskCount: number;
  completedTaskCount: number;
  validSubmissionCount: number;
}

export function shouldShowCompletionBadge(state?: string | null): boolean {
  const value = (state || '').toUpperCase();
  return value === 'INCOMPLETE' || value === 'COMPLETED' || value === 'NOT_REQUIRED';
}

/** 圈子未配置时不展示「已完成/未完成」总态。 */
export function shouldShowGroupCompletion(state?: string | null): boolean {
  const value = (state || '').toUpperCase();
  return value !== '' && value !== 'NOT_CONFIGURED';
}

export function completionStateLabel(
  state?: string | null,
  scope: CompletionScope = 'TASK',
): string {
  const value = (state || '').toUpperCase();
  if (value === 'COMPLETED') return scope === 'TASK' ? '已打卡' : '今日已完成';
  if (value === 'INCOMPLETE') return scope === 'TASK' ? '未打卡' : '今日未完成';
  if (value === 'NOT_REQUIRED') return '今日无打卡要求';
  if (value === 'NOT_CONFIGURED') {
    return scope === 'GROUP' ? '暂无圈子完成总态' : '未配置';
  }
  return '状态未知';
}

export function completionProgressLabel(status: Pick<
  CompletionStatus,
  'state' | 'requiredTaskCount' | 'completedTaskCount' | 'validSubmissionCount' | 'scopeType'
>): string {
  const state = (status.state || '').toUpperCase();
  const required = Math.max(0, status.requiredTaskCount || 0);
  const completed = Math.max(0, status.completedTaskCount || 0);
  const submissions = Math.max(0, status.validSubmissionCount || 0);
  const scope = String(status.scopeType || '').toUpperCase();

  if (state === 'NOT_CONFIGURED') {
    return scope === 'PLAN' ? '' : '所有活动均可自愿参与';
  }
  if (state === 'NOT_REQUIRED') {
    return scope === 'TASK' ? '今天没有安排打卡' : '';
  }
  if (scope === 'TASK') {
    if (state === 'COMPLETED') {
      return submissions > 1 ? `今日有效提交 ${submissions} 次（计 1 个完成日）` : '今日已打卡';
    }
    return '今日还差 1 次有效打卡';
  }
  const remain = Math.max(0, required - completed);
  if (state === 'COMPLETED') {
    return required > 0 ? `已完成 ${completed}/${required} 项` : '今日已完成';
  }
  return remain > 0 ? `活动进度 ${completed}/${required}，还差 ${remain} 项` : `活动进度 ${completed}/${required}`;
}

export function completionToneClass(state?: string | null): string {
  const value = (state || '').toUpperCase();
  if (value === 'COMPLETED') return 'completion--done';
  if (value === 'INCOMPLETE') return 'completion--todo';
  if (value === 'NOT_REQUIRED') return 'completion--idle';
  return 'completion--muted';
}

export function mapCompletionError(error: unknown): string {
  if (!(error instanceof AppError)) return '完成状态加载失败，请重试';
  if (error.code === 'RESOURCE_NOT_FOUND' || error.code === 404) {
    return '暂无权限查看完成状态';
  }
  if (error.code === 'VALIDATION_FAILED' || error.code === 400) {
    return error.message || '完成状态参数无效';
  }
  if (error.code === 'FORBIDDEN' || error.code === 403) {
    return '暂无权限查看完成状态';
  }
  if (error.code === 'NETWORK_ERROR' || error.code === 'TIMEOUT') {
    return error.message || '网络连接异常，请检查网络';
  }
  return error.message || '完成状态加载失败，请重试';
}

function qs(date?: string): string {
  return date ? `?date=${encodeURIComponent(date)}` : '';
}

export const completionService = {
  activity(activityId: string, date?: string) {
    return request<CompletionStatus>({
      path: `/activities/${encodeURIComponent(activityId)}/completion${qs(date)}`,
      showErrorToast: false,
    });
  },
  plan(planId: string, date?: string) {
    return request<CompletionStatus>({
      path: `/plans/${encodeURIComponent(planId)}/completion${qs(date)}`,
      showErrorToast: false,
    });
  },
  group(groupId: string, date?: string) {
    return request<CompletionStatus>({
      path: `/groups/${encodeURIComponent(groupId)}/completion${qs(date)}`,
      showErrorToast: false,
    });
  },
};
