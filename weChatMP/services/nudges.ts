import { request, AppError } from './http';
import type { Activity } from './activities';
import { newIdempotencyKey } from '../utils/idempotency';

/** M6-PM-02 / M6-BE-03 */
export type NudgeMode = 'SINGLE' | 'INCOMPLETE';

export type NudgeSkipReason =
  | 'DAILY_LIMIT'
  | 'INTERVAL'
  | 'IN_PROGRESS'
  | 'NO_SUBSCRIPTION'
  | 'NOT_ELIGIBLE'
  | 'TEMPLATE_UNAVAILABLE'
  | string;

export interface NudgeCandidate {
  userId: string;
  nickname: string | null;
  avatarUrl: string | null;
  hasSubscription: boolean;
  canSend: boolean;
  reason: NudgeSkipReason | null;
  sentToday: number;
  nextAllowedAt: string | Date | null;
}

export interface NudgeCandidatesResult {
  businessDate: string;
  total: number;
  sendableCount: number;
  items: NudgeCandidate[];
  page: number;
  pageSize: number;
}

export interface NudgeDeliveryDetail {
  recipientId: string;
  status: string;
  reason: string | null;
  sentAt: string | Date | null;
}

export interface NudgeBatch {
  id: string;
  status: string;
  requestedCount: number;
  eligibleCount: number;
  sentCount: number;
  failedCount: number;
  skippedCount: number;
  createdAt: string | Date;
  completedAt: string | Date | null;
  details: NudgeDeliveryDetail[];
}

export interface NudgeBatchList {
  items: NudgeBatch[];
  total: number;
  page: number;
  pageSize: number;
}

export const nudgeCopy = {
  entryTitle: '催办未完成',
  entryDesc: '向今日未完成成员发送催办；每人每日最多 2 次、间隔 2 小时',
  pageTitle: '催办未完成',
  empty: '今天都完成了',
  sendableZero: '暂无可发送对象（可能已完成、无订阅次数或已达催办上限）',
  batchConfirm: (n: number) =>
    `将向 ${n} 人发送催办，受每人每日 2 次、间隔 2 小时限制。是否继续？`,
  singleConfirm: (name: string) => `向 ${name} 发送催办？每人每日最多 2 次、间隔 2 小时。`,
  summary: (sent: number, skipped: number, failed: number) =>
    `成功 ${sent} 人，跳过 ${skipped} 人，失败 ${failed} 人`,
  forbidden: '仅活动创建者可催办',
  rateLimited: '今日已达催办上限或间隔不足 2 小时',
  noSub: '对方未授权或次数用尽',
  inProgress: '该成员催办处理中，请稍后再试',
  notEligible: '今日已完成或无需打卡',
  templateUnavailable: '提醒模板暂不可用，请稍后重试',
  help: '催办由你主动发起，与个人提醒、活动未打卡提醒互不占用「每日一条」去重；仍共用订阅授权次数。不保证微信一定送达。',
  batchCta: '批量催办可发对象',
  singleCta: '催办',
  backToList: '返回列表',
  historyTitle: '最近催办',
} as const;

const REASON_LABEL: Record<string, string> = {
  DAILY_LIMIT: nudgeCopy.rateLimited,
  INTERVAL: nudgeCopy.rateLimited,
  IN_PROGRESS: nudgeCopy.inProgress,
  NO_SUBSCRIPTION: nudgeCopy.noSub,
  NOT_ELIGIBLE: nudgeCopy.notEligible,
  TEMPLATE_UNAVAILABLE: nudgeCopy.templateUnavailable,
};

const DETAIL_STATUS_LABEL: Record<string, string> = {
  SENT: '已发送',
  SKIPPED: '已跳过',
  FAILED: '失败',
  UNKNOWN: '结果未知',
  RESERVED: '处理中',
};

export function canNudgeActivity(
  activity: Pick<Activity, 'ownerId' | 'type' | 'status'> | null | undefined,
  selfId?: string | null,
): boolean {
  if (!activity || !selfId) return false;
  if (activity.type !== 'CHECKIN') return false;
  if (activity.status !== 'PUBLISHED') return false;
  return Boolean(activity.ownerId) && activity.ownerId === selfId;
}

export function nudgeReasonLabel(reason: string | null | undefined): string {
  if (!reason) return '';
  return REASON_LABEL[String(reason).toUpperCase()] || String(reason);
}

export function nudgeDetailStatusLabel(status: string | null | undefined): string {
  const key = String(status || '').toUpperCase();
  return DETAIL_STATUS_LABEL[key] || key || '处理中';
}

export function candidateDisplayName(row: Pick<NudgeCandidate, 'nickname' | 'userId'>): string {
  const name = String(row.nickname || '').trim();
  if (name) return name;
  const id = String(row.userId || '');
  return id ? `成员 ${id.slice(0, 6)}` : '成员';
}

export function formatNextAllowedAt(value: string | Date | null | undefined): string {
  if (!value) return '';
  const ts = typeof value === 'string' ? Date.parse(value) : value.getTime();
  if (!Number.isFinite(ts)) return '';
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())} 后可再催`;
}

export function mapNudgeError(error: unknown): string {
  if (error instanceof AppError) {
    if (error.code === 'RESOURCE_NOT_FOUND' || error.code === 404) {
      return nudgeCopy.forbidden;
    }
    if (error.message) return error.message;
  }
  if (error instanceof Error && error.message) return error.message;
  return '催办失败，请稍后重试';
}

export const nudgeService = {
  candidates: (activityId: string, page = 1, pageSize = 50) =>
    request<NudgeCandidatesResult>({
      path: `/activities/${encodeURIComponent(activityId)}/nudge-candidates`,
      method: 'GET',
      data: { page, pageSize },
      showErrorToast: false,
    }),

  create: async (
    activityId: string,
    body: { mode: NudgeMode; recipientId?: string; targetDate?: string },
  ) => {
    const key = await newIdempotencyKey('nudge');
    return request<NudgeBatch, typeof body>({
      path: `/activities/${encodeURIComponent(activityId)}/nudges`,
      method: 'POST',
      data: body,
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    });
  },

  list: (activityId: string, page = 1, pageSize = 5) =>
    request<NudgeBatchList>({
      path: `/activities/${encodeURIComponent(activityId)}/nudges`,
      method: 'GET',
      data: { page, pageSize },
      showErrorToast: false,
    }),
};
