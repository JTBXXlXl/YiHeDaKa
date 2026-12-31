import { request, AppError } from './http';

export type InboxKind = 'COMMENT' | 'REPLY' | 'REVIEW' | 'LIKE_SUMMARY' | 'REPORT_RESULT' | string;

export interface InboxMessage {
  id: string;
  kind: InboxKind;
  actorId?: string | null;
  actorName?: string | null;
  submissionId?: string | null;
  targetId?: string | null;
  groupName?: string | null;
  activityTitle?: string | null;
  itemCount?: number;
  bucketDate?: string | Date | null;
  readAt?: string | Date | null;
  createdAt: string | Date;
  canOpen?: boolean;
  fileCategory?: string | null;
  fileAuditStatus?: string | null;
  fileUploadedAt?: string | Date | null;
  draftKind?: string | null;
}

export interface InboxListResult {
  items: InboxMessage[];
  total: number;
  unreadCount: number;
  page: number;
  pageSize: number;
}

export const inboxCopy = {
  title: '站内信',
  empty: '暂无消息',
  unavailable: '消息加载失败，请重试',
  closedTarget: '原内容已不可查看',
  noDetail: '此消息暂无详情入口',
  reportResult: '举报处理结果已通知，暂无详情入口',
  retry: '加载失败，请重试',
} as const;

const groupNotices: Record<string, [string, string]> = {
  GROUP_ADMIN_GRANTED: ['管理员任命', '你已成为{group}的管理员'],
  GROUP_ADMIN_REVOKED: ['管理员身份变更', '你在{group}的管理员身份已取消'],
  GROUP_OWNER_GRANTED: ['圈主变更', '你已成为{group}的圈主'],
  GROUP_OWNER_SENT: ['圈主转让成功', '你已转让{group}的圈主身份，现为普通成员'],
  GROUP_REMOVED: ['成员变更', '你已被移出{group}'],
  GROUP_DISABLED: ['成员资格暂停', '你在{group}的成员资格已暂停'],
  GROUP_ENABLED: ['成员资格恢复', '你在{group}的成员资格已恢复'],
  GROUP_JOIN_APPROVED: ['入圈申请通过', '你已加入{group}'],
  GROUP_JOIN_REJECTED: ['入圈申请未通过', '你加入{group}的申请未通过'],
  GROUP_PERMISSION_GRANTED: ['权限变更', '你在{group}获得了新的管理权限'],
  GROUP_PERMISSION_REVOKED: ['权限变更', '你在{group}的管理权限已被收回'],
  GROUP_ACTIVITY: ['圈子新活动', ''],
};

export function inboxKindLabel(kind?: string | null): string {
  const key = String(kind || '').toUpperCase();
  if (groupNotices[key]) return groupNotices[key][0];
  if (key === 'COMMENT') return '收到评论';
  if (key === 'REPLY') return '收到回复';
  if (key === 'REVIEW') return '收到圈主点评';
  if (key === 'LIKE_SUMMARY') return '点赞汇总';
  if (key === 'REPORT_RESULT') return '举报处理结果';
  if (key === 'FILE_REVIEW_REJECTED') return '内容未通过';
  if (key === 'FILE_REVIEW_DELAYED') return '内容处理中';
  if (key === 'FILE_REVIEW_PASSED') return '内容已通过';
  if (key === 'FILE_REVIEW_TIMED_OUT') return '内容未通过';
  if (key.startsWith('CONTENT_') && key.endsWith('_NEEDS_EDIT')) return '内容需要修改';
  return '消息';
}

export function inboxMessageSummary(row: InboxMessage): string {
  const kind = String(row.kind || '').toUpperCase();
  const circle = row.groupName ? '「' + row.groupName + '」' : '该圈子';
  if (kind === 'GROUP_ACTIVITY') return row.activityTitle
    ? circle + '发布了新活动「' + row.activityTitle + '」'
    : '该活动已不可查看';
  if (groupNotices[kind]) return groupNotices[kind][1].replace('{group}', () => circle);
  const fileKind = row.fileCategory === 'IMAGE' ? '图片' : row.fileCategory === 'AUDIO' ? '音频' : '内容';
  const uploaded = row.fileUploadedAt ? `${formatInboxTime(row.fileUploadedAt)}上传的` : '';
  if (kind === 'LIKE_SUMMARY') {
    const count = Math.max(1, Number(row.itemCount) || 1);
    const actor = row.actorName?.trim() || '有人';
    return count > 1
      ? `${actor}等 ${count} 人给你的打卡点了赞`
      : `${actor}给你的打卡点了个赞`;
  }
  if (kind === 'COMMENT') return `${row.actorName?.trim() || '有人'}评论了你的打卡`;
  if (kind === 'REPLY') return `${row.actorName?.trim() || '有人'}回复了你的评论`;
  if (kind === 'REVIEW') return `${row.actorName?.trim() || '圈主'}点评了你的打卡`;
  if (kind === 'REPORT_RESULT') return '你的举报已有处理结果';
  if (kind === 'FILE_REVIEW_REJECTED') return `您发布的${uploaded}${fileKind}未通过，请重新上传`;
  if (kind === 'FILE_REVIEW_DELAYED') return `您发布的${uploaded}${fileKind}还在处理中，暂时仅自己可见，请稍后再看`;
  if (kind === 'FILE_REVIEW_PASSED') return `您发布的${uploaded}${fileKind}已通过，可以正常展示了`;
  if (kind === 'FILE_REVIEW_TIMED_OUT') return `您发布的${uploaded}${fileKind}未通过，请重新上传`;
  if (kind.startsWith('CONTENT_') && kind.endsWith('_NEEDS_EDIT')) return '您提交的内容未通过，请在 7 天内修改后重试';
  return inboxKindLabel(row.kind);
}

export function formatInboxTime(value?: string | Date | null): string {
  if (!value) return '';
  const ts = typeof value === 'string' ? Date.parse(value) : value.getTime();
  if (!Number.isFinite(ts)) return '';
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function mapInboxError(error: unknown): string {
  if (error instanceof AppError && error.message) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return inboxCopy.unavailable;
}

export const inboxService = {
  list(page = 1, pageSize = 8) {
    return request<InboxListResult>({
      path: '/inbox',
      method: 'GET',
      data: { page, pageSize },
      showErrorToast: false,
    });
  },
  markRead(id: string) {
    return request<{ id: string; readAt: string }>({
      path: `/inbox/${encodeURIComponent(id)}/read`,
      method: 'PUT',
      data: {},
      showErrorToast: false,
    });
  },
  markAllRead() {
    return request<{ updatedCount: number }>({
      path: '/inbox/read-all', method: 'PUT', data: {}, showErrorToast: false,
    });
  },
  delete(id: string) {
    return request<{ id: string }>({
      path: `/inbox/${encodeURIComponent(id)}`, method: 'DELETE', showErrorToast: false,
    });
  },
};
