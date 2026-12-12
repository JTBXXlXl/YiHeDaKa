import { request, AppError } from './http';
import type { Activity } from './activities';
import type { CheckinLocationPayload } from './checkins';

export type MakeupRequestStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'COMPLETED'
  | 'EXPIRED';

export interface MakeupRule {
  activityId: string;
  enabled: boolean;
  requestWindowDays: number;
  monthlyQuota: number | null;
  activityQuota: number | null;
  requiresApproval: boolean;
  restoreStreak: boolean;
  countForLeaderboard: boolean;
  version: number;
}

export interface MakeupRuleInput {
  enabled: boolean;
  requestWindowDays: number;
  monthlyQuota: number | null;
  activityQuota: number | null;
  requiresApproval: boolean;
  restoreStreak: boolean;
  countForLeaderboard: boolean;
}

export interface MakeupRequest {
  id: string;
  activityId: string;
  userId: string;
  targetDate: string;
  status: MakeupRequestStatus;
  expiresAt: string;
  reason: string | null;
  reviewComment: string | null;
  reviewedAt: string | null;
  submissionId: string | null;
}

export interface MakeupRequestPage {
  items: MakeupRequest[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CreateMakeupRequestInput {
  targetDate: string;
  reason?: string;
}

export interface ReviewMakeupInput {
  comment?: string;
}

export interface SubmitMakeupInput {
  /** M13：与正式打卡相同，CHECKIN 补卡必填标题 */
  title: string;
  text?: string;
  fileIds?: string[];
  batchId?: string;
  location?: CheckinLocationPayload;
}

export interface MakeupSubmissionResult {
  requestId: string;
  submissionId: string;
  versionId: string;
  targetDate: string;
  actualSubmittedAt: string;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const MAKEUP_STATUS_LABELS: Record<MakeupRequestStatus, string> = {
  PENDING: '补卡申请审批中，等待圈主审核',
  APPROVED: '待补交',
  REJECTED: '已驳回',
  COMPLETED: '已完成',
  EXPIRED: '已过期',
};

/** 列表筛选项等短标签（PENDING 长文案留给状态展示） */
export const MAKEUP_STATUS_SHORT_LABELS: Record<MakeupRequestStatus, string> = {
  PENDING: '待圈主审',
  APPROVED: '待补交',
  REJECTED: '已驳回',
  COMPLETED: '已完成',
  EXPIRED: '已过期',
};

export function defaultMakeupRule(activityId = ''): MakeupRule {
  return {
    activityId,
    enabled: false,
    requestWindowDays: 7,
    monthlyQuota: 1,
    activityQuota: null,
    requiresApproval: true,
    restoreStreak: false,
    countForLeaderboard: false,
    version: 0,
  };
}

export function summarizeMakeupRule(rule: MakeupRule, isGroupActivity = false): string[] {
  if (!rule.enabled) return ['本活动未开启补卡'];
  const approval = isGroupActivity
    ? '须圈主审批（群组强制）'
    : rule.requiresApproval
      ? '需要创建者审批'
      : '免审直接待补交';
  return [
    `申请窗口：目标日后 ${rule.requestWindowDays} 天内`,
    `月额度：${rule.monthlyQuota == null ? '不限' : `${rule.monthlyQuota} 次`}`,
    `活动额度：${rule.activityQuota == null ? '不限' : `${rule.activityQuota} 次`}`,
    `审批：${approval}`,
    `连续天数：${rule.restoreStreak ? '恢复' : '不恢复'}`,
    `排行榜：${rule.countForLeaderboard ? '计入' : '不计入'}`,
  ];
}

export function validateMakeupRuleInput(input: MakeupRuleInput): string {
  if (!Number.isInteger(input.requestWindowDays) || input.requestWindowDays < 1 || input.requestWindowDays > 365) {
    return '申请窗口须为 1–365 天';
  }
  if (input.monthlyQuota != null) {
    if (!Number.isInteger(input.monthlyQuota) || input.monthlyQuota < 1 || input.monthlyQuota > 31) {
      return '月额度须为 1–31，或不限额';
    }
  }
  if (input.activityQuota != null) {
    if (!Number.isInteger(input.activityQuota) || input.activityQuota < 1 || input.activityQuota > 1000) {
      return '活动额度须为 1–1000，或不限额';
    }
  }
  return '';
}

export function validateMakeupApplyInput(input: CreateMakeupRequestInput): string {
  if (!DATE_RE.test(input.targetDate || '')) return '请选择有效的目标业务日（YYYY-MM-DD）';
  const reason = (input.reason || '').trim();
  if (reason.length > 500) return '申请原因不能超过 500 字';
  return '';
}

export function validateRejectComment(comment: string): string {
  const trimmed = comment.trim();
  if (!trimmed) return '驳回必须填写原因';
  if (trimmed.length > 500) return '驳回原因不能超过 500 字';
  return '';
}

export function canConfigureMakeup(activity: Activity | null | undefined): boolean {
  if (!activity) return false;
  if (activity.type !== 'CHECKIN') return false;
  const caps = activity.capabilities;
  const allowed =
    caps?.canManageMakeup === true ||
    (caps?.canManageMakeup == null && Boolean(caps?.canManage));
  if (!allowed) return false;
  return activity.status === 'PUBLISHED' || activity.status === 'ENDED';
}

/** 是否群组打卡活动（补卡强制圈主审） */
export function isGroupMakeupActivity(activity: Activity | null | undefined): boolean {
  return Boolean(activity?.groupId);
}

export function canApplyMakeup(activity: Activity | null | undefined, rule: MakeupRule | null | undefined): boolean {
  if (!activity || !rule?.enabled) return false;
  if (activity.type !== 'CHECKIN') return false;
  if (!(activity.status === 'PUBLISHED' || activity.status === 'ENDED')) return false;
  return Boolean(activity.capabilities?.canSubmit);
}

export function canReviewMakeup(status: MakeupRequestStatus): boolean {
  return status === 'PENDING';
}

export function canSubmitMakeup(status: MakeupRequestStatus): boolean {
  return status === 'APPROVED';
}

export function isTerminalMakeupStatus(status: MakeupRequestStatus): boolean {
  return status === 'REJECTED' || status === 'COMPLETED' || status === 'EXPIRED';
}

export function mapMakeupError(error: unknown): string {
  if (!(error instanceof AppError)) return '操作失败，请重试';
  if (error.code === 'ACTIVITY_MEMBERSHIP_REQUIRED') return '请先通过邀请加入本任务';
  if (error.code === 'MAKEUP_WINDOW_EXPIRED') return '已超过补卡申请期限';
  if (error.code === 'MAKEUP_QUOTA_EXCEEDED') return '本月或本活动补卡次数已用完';
  if (error.code === 'CHECKIN_DAILY_LIMIT_REACHED') return '目标日打卡次数已达上限';
  if (error.code === 'CONFLICT') {
    if (/有效打卡|已有打卡/i.test(error.message || '')) return '该日已有有效打卡，无需补卡';
    return error.message || '补卡状态冲突，请刷新后重试';
  }
  if (error.code === 'RESOURCE_NOT_FOUND') return error.message || '补卡资源不存在或无权限';
  if (error.code === 'VALIDATION_FAILED') return error.message || '补卡参数无效';
  if (error.code === 'TIMEOUT' || error.code === 'NETWORK_ERROR') return error.message;
  return error.message || '操作失败，请重试';
}

export const makeupService = {
  getRule: (activityId: string) =>
    request<MakeupRule>({
      path: `/activities/${encodeURIComponent(activityId)}/makeup-rule`,
      showErrorToast: false,
    }),

  upsertRule: (activityId: string, input: MakeupRuleInput) =>
    request<MakeupRule, MakeupRuleInput>({
      path: `/activities/${encodeURIComponent(activityId)}/makeup-rule`,
      method: 'PUT',
      data: input,
      showErrorToast: false,
    }),

  createRequest: (activityId: string, input: CreateMakeupRequestInput, key: string) =>
    request<MakeupRequest, CreateMakeupRequestInput>({
      path: `/activities/${encodeURIComponent(activityId)}/makeup-requests`,
      method: 'POST',
      data: input,
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    }),

  listMine: (query: { page?: number; pageSize?: number; status?: MakeupRequestStatus } = {}) =>
    request<MakeupRequestPage>({
      path: '/me/makeup-requests',
      data: query as Record<string, string | number>,
      showErrorToast: false,
    }),

  listActivity: (
    activityId: string,
    query: { page?: number; pageSize?: number; status?: MakeupRequestStatus } = {},
  ) =>
    request<MakeupRequestPage>({
      path: `/activities/${encodeURIComponent(activityId)}/makeup-requests`,
      data: query as Record<string, string | number>,
      showErrorToast: false,
    }),

  approve: (requestId: string, input: ReviewMakeupInput = {}) =>
    request<MakeupRequest, ReviewMakeupInput>({
      path: `/makeup-requests/${encodeURIComponent(requestId)}/approve`,
      method: 'POST',
      data: input,
      showErrorToast: false,
    }),

  reject: (requestId: string, input: ReviewMakeupInput) =>
    request<MakeupRequest, ReviewMakeupInput>({
      path: `/makeup-requests/${encodeURIComponent(requestId)}/reject`,
      method: 'POST',
      data: input,
      showErrorToast: false,
    }),

  submit: (requestId: string, input: SubmitMakeupInput, key: string) =>
    request<MakeupSubmissionResult, SubmitMakeupInput>({
      path: `/makeup-requests/${encodeURIComponent(requestId)}/submission`,
      method: 'POST',
      data: input,
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    }),
};
