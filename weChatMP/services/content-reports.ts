import { request, AppError } from './http';
import { interactionUiCopy } from './checkin-interactions';

export type ReportTargetType =
  | 'CHECKIN_SUBMISSION'
  | 'CHECKIN_COMMENT'
  | 'CHECKIN_REVIEW';

export type ReportReason = 'SPAM' | 'ABUSE' | 'ILLEGAL' | 'OTHER';
export type ReportAction = 'HIDE' | 'NO_ACTION' | 'DELETE_SOFT';
export type ReportStatus = 'OPEN' | 'IN_REVIEW' | 'RESOLVED' | 'REJECTED';

export interface ContentReport {
  id: string;
  targetType: ReportTargetType | string;
  targetId: string;
  submissionId?: string;
  reason: ReportReason | string;
  description?: string | null;
  status: ReportStatus | string;
  action?: ReportAction | string | null;
  resolution?: string | null;
  createdAt?: string;
  reviewedAt?: string | null;
}

export const REPORT_REASON_OPTIONS: Array<{ value: ReportReason; label: string }> = [
  { value: 'SPAM', label: '垃圾广告' },
  { value: 'ABUSE', label: '辱骂骚扰' },
  { value: 'ILLEGAL', label: '违法违规' },
  { value: 'OTHER', label: '其他' },
];

export const reportCopy = {
  title: '举报',
  success: interactionUiCopy.reportSuccess,
  hidden: interactionUiCopy.hidden,
  selfForbidden: '不能举报自己的内容',
  otherNeedDetail: '选择「其他」时请填写 1–200 字说明',
  reviewTitle: '举报审核',
  empty: '暂无举报工单',
  resolveHide: '屏蔽内容',
  resolveNone: '不处理并驳回',
  resolveDelete: '软删评论/点评',
} as const;

export function reportStatusLabel(status?: string | null): string {
  const key = String(status || '').toUpperCase();
  if (key === 'OPEN') return '待处理';
  if (key === 'IN_REVIEW') return '处理中';
  if (key === 'RESOLVED') return '已处理';
  if (key === 'REJECTED') return '已驳回';
  return status || '未知';
}

export function reportReasonLabel(reason?: string | null): string {
  const found = REPORT_REASON_OPTIONS.find((row) => row.value === reason);
  return found?.label || String(reason || '');
}

export function reportTargetLabel(type?: string | null): string {
  const key = String(type || '').toUpperCase();
  if (key === 'CHECKIN_SUBMISSION') return '打卡';
  if (key === 'CHECKIN_COMMENT') return '评论';
  if (key === 'CHECKIN_REVIEW') return '点评';
  return '内容';
}

export function isHiddenContent(content?: string | null): boolean {
  return String(content || '').trim() === reportCopy.hidden;
}

export function mapReportError(error: unknown): string {
  if (!(error instanceof AppError)) return '举报失败，请重试';
  if (error.code === 'CONFLICT' || error.code === 409) {
    return error.message || '该内容已有进行中的举报';
  }
  if (error.code === 'FORBIDDEN' || error.code === 403) {
    return error.message || reportCopy.selfForbidden;
  }
  if (error.code === 'RESOURCE_NOT_FOUND' || error.code === 404) {
    return error.message || '暂无权限或内容不可举报';
  }
  if (error.code === 'VALIDATION_FAILED' || error.code === 400) {
    return error.message || '请完善举报信息';
  }
  return error.message || '举报失败，请重试';
}

export const contentReportService = {
  create(input: {
    targetType: ReportTargetType;
    targetId: string;
    reason: ReportReason;
    description?: string;
  }) {
    return request<ContentReport, typeof input>({
      path: '/content-reports',
      method: 'POST',
      data: input,
      showErrorToast: false,
    });
  },
  mine() {
    return request<ContentReport[]>({
      path: '/content-reports/mine',
      showErrorToast: false,
    });
  },
  listByActivity(activityId: string) {
    return request<ContentReport[]>({
      path: `/content-reports/activity/${encodeURIComponent(activityId)}`,
      showErrorToast: false,
    });
  },
  review(
    id: string,
    body: {
      status: 'IN_REVIEW' | 'RESOLVED' | 'REJECTED';
      action?: ReportAction;
      resolution?: string;
    },
  ) {
    return request<ContentReport, typeof body>({
      path: `/content-reports/${encodeURIComponent(id)}/review`,
      method: 'POST',
      data: body,
      showErrorToast: false,
    });
  },
};
