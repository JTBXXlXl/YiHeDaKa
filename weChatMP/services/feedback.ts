import { request, AppError } from './http';
import {
  createDefaultSupportContext,
  sanitizeSupportContext,
  type CustomerServiceContext,
} from './customer-service';
import { classifyUploadFile, uploadService } from './uploads';
import { putUploadObject } from '../utils/cos-put';
import { compressForUpload } from '../utils/media-compress';
import { newIdempotencyKey } from '../utils/idempotency';
import { newUuid } from '../utils/uuid';

/** 与 M7-PM-02 R2 对齐 */
export type FeedbackCategory =
  | 'BUG'
  | 'ACCOUNT'
  | 'CHECKIN_UPLOAD'
  | 'REMINDER_NOTIFY'
  | 'PRIVACY_SAFETY'
  | 'OTHER';

export type FeedbackStatus = 'OPEN' | 'IN_PROGRESS' | 'WAITING_USER' | 'RESOLVED' | 'CLOSED';
export type FeedbackPriority = 'P0' | 'P1' | 'P2' | 'P3';
export type FeedbackSenderType = 'USER' | 'STAFF' | 'STAFF_INTERNAL' | 'SYSTEM';

export interface FeedbackCategoryOption {
  value: FeedbackCategory;
  label: string;
}

/** 对齐 M7-BE-02 白名单：pagePath / activityId / groupId / requestId / env / libVersion */
export interface FeedbackClientContext {
  pagePath?: string;
  activityId?: string;
  groupId?: string;
  requestId?: string;
  env?: string;
  libVersion?: string;
}

export interface FeedbackAttachment {
  fileId: string;
  url?: string | null;
  mimeType?: string | null;
}

export interface FeedbackMessage {
  id: string;
  senderType: FeedbackSenderType | string;
  body: string;
  createdAt?: string;
  attachments?: FeedbackAttachment[];
}

export interface FeedbackTicketSummary {
  id: string;
  category: FeedbackCategory | string;
  subject: string;
  status: FeedbackStatus | string;
  priority?: FeedbackPriority | string | null;
  createdAt?: string;
  updatedAt?: string;
  resolvedAt?: string | null;
}

export interface FeedbackTicketDetail extends FeedbackTicketSummary {
  description: string;
  /** 用户端脱敏联系方式，如 ****1234；禁止依赖明文字段展示 */
  contactPhoneMasked?: string | null;
  contactPhone?: string | null;
  clientContext?: FeedbackClientContext | null;
  attachments?: FeedbackAttachment[];
  messages?: FeedbackMessage[];
  resolution?: string | null;
}

export interface FeedbackTicketPage {
  items: FeedbackTicketSummary[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CreateFeedbackTicketInput {
  category: FeedbackCategory;
  subject: string;
  description: string;
  contactPhone?: string;
  clientContext?: FeedbackClientContext;
  attachmentFileIds?: string[];
}

export const FEEDBACK_CATEGORIES: FeedbackCategoryOption[] = [
  { value: 'CHECKIN_UPLOAD', label: '打卡与上传' },
  { value: 'BUG', label: '功能异常' },
  { value: 'ACCOUNT', label: '账号与登录' },
  { value: 'REMINDER_NOTIFY', label: '提醒与通知' },
  { value: 'PRIVACY_SAFETY', label: '隐私与安全' },
  { value: 'OTHER', label: '其他建议' },
];

export const feedbackCopy = {
  createTitle: '意见反馈',
  listTitle: '我的工单',
  detailTitle: '工单详情',
  success: '已提交，我们会尽快处理',
  emptyList: '还没有反馈记录',
  slaHint: '一般在 2 天内回复',
  waitingUser: '客服正在等待你的补充',
  resolved: '已解决；若仍有问题可申请重开',
  closed: '工单已关闭',
  cancelConfirm: '仅未接单时可取消。确认取消该反馈？',
  reopenPrompt: '请说明仍未解决的原因（1–200 字）',
  otherNeedDetail: '选择「其他建议」时请填写说明',
  phoneHint: '选填；仅用于回访，详情页将脱敏展示',
  attachHint: '最多 3 张截图',
  reportSeparate: '内容举报请走打卡详情「举报」，与意见反馈分开处理',
  unavailable: '反馈服务暂时不可用',
  notFound: '工单不存在或无权查看',
} as const;

const SUBJECT_MAX = 40;
const DESCRIPTION_MAX = 2000;
const REOPEN_REASON_MAX = 200;
const ATTACH_MAX = 3;
const IMAGE_MAX_BYTES = 10 * 1024 * 1024;

export function feedbackCategoryLabel(category?: string | null): string {
  const found = FEEDBACK_CATEGORIES.find((row) => row.value === category);
  return found?.label || String(category || '');
}

export function feedbackStatusLabel(status?: string | null): string {
  const key = String(status || '').toUpperCase();
  if (key === 'OPEN') return '待接单';
  if (key === 'IN_PROGRESS') return '处理中';
  if (key === 'WAITING_USER') return '待补充';
  if (key === 'RESOLVED') return '已解决';
  if (key === 'CLOSED') return '已关闭';
  return status || '未知';
}

export function feedbackPriorityLabel(priority?: string | null): string {
  const key = String(priority || '').toUpperCase();
  if (key === 'P0') return '紧急';
  if (key === 'P1') return '高';
  if (key === 'P2') return '中';
  if (key === 'P3') return '低';
  return '';
}

/** 详情展示用：优先脱敏字段；若误回明文则本地遮罩，不原样展示 */
export function displayContactPhone(ticket?: Pick<FeedbackTicketDetail, 'contactPhoneMasked' | 'contactPhone'> | null): string {
  const masked = String(ticket?.contactPhoneMasked || '').trim();
  if (masked) return masked;
  const raw = String(ticket?.contactPhone || '').trim();
  if (!raw) return '';
  return maskContactPhone(raw);
}

export function maskContactPhone(phone: string): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 4) return digits ? '****' : '';
  return `****${digits.slice(-4)}`;
}

export function isUserVisibleMessage(message?: Pick<FeedbackMessage, 'senderType'> | null): boolean {
  const type = String(message?.senderType || '').toUpperCase();
  return type !== 'STAFF_INTERNAL';
}

export function canCancelTicket(status?: string | null): boolean {
  return String(status || '').toUpperCase() === 'OPEN';
}

export function canReplyTicket(status?: string | null): boolean {
  const key = String(status || '').toUpperCase();
  return key === 'OPEN' || key === 'IN_PROGRESS' || key === 'WAITING_USER';
}

export function canReopenTicket(status?: string | null): boolean {
  const key = String(status || '').toUpperCase();
  return key === 'RESOLVED' || key === 'CLOSED';
}

export function validateCreateFeedbackInput(input: {
  category: FeedbackCategory | string;
  subject: string;
  description: string;
  contactPhone?: string;
  attachmentFileIds?: string[];
}): string {
  if (!FEEDBACK_CATEGORIES.some((row) => row.value === input.category)) {
    return '请选择问题类型';
  }
  const subject = String(input.subject || '').trim();
  if (!subject) return '请填写标题';
  if (subject.length > SUBJECT_MAX) return `标题不能超过 ${SUBJECT_MAX} 字`;
  const description = String(input.description || '').trim();
  if (!description) return '请填写详细说明';
  if (description.length > DESCRIPTION_MAX) return `说明不能超过 ${DESCRIPTION_MAX} 字`;
  if (input.category === 'OTHER' && description.length < 1) return feedbackCopy.otherNeedDetail;
  const phone = String(input.contactPhone || '').trim();
  if (phone && !/^1\d{10}$/.test(phone) && !/^\+?\d{6,20}$/.test(phone.replace(/[\s-]/g, ''))) {
    return '联系电话格式不正确';
  }
  const files = (input.attachmentFileIds || []).filter(Boolean);
  if (files.length > ATTACH_MAX) return `截图最多 ${ATTACH_MAX} 张`;
  return '';
}

export function validateReplyInput(body: string): string {
  const text = String(body || '').trim();
  if (!text) return '请填写补充内容';
  if (text.length > DESCRIPTION_MAX) return `补充内容不能超过 ${DESCRIPTION_MAX} 字`;
  return '';
}

export function validateReopenReason(reason: string): string {
  const text = String(reason || '').trim();
  if (!text) return '请填写重开原因';
  if (text.length > REOPEN_REASON_MAX) return `重开原因不能超过 ${REOPEN_REASON_MAX} 字`;
  return '';
}

export function buildFeedbackClientContext(input?: {
  topic?: FeedbackCategory;
  activityId?: string;
  groupId?: string;
  requestId?: string;
}): FeedbackClientContext {
  const ctx: CustomerServiceContext = sanitizeSupportContext(
    createDefaultSupportContext({
      topic: input?.topic || 'BUG',
      path: '',
      activityId: input?.activityId,
      groupId: input?.groupId,
      requestId: input?.requestId,
    }),
  );
  const next: FeedbackClientContext = {};
  // 意见反馈不携带页面地址
  if (ctx.activityId) next.activityId = ctx.activityId;
  if (ctx.groupId) next.groupId = ctx.groupId;
  if (ctx.requestId) next.requestId = ctx.requestId;
  if (ctx.env) next.env = ctx.env;
  if (ctx.sdk) next.libVersion = ctx.sdk;
  return next;
}

export type FeedbackImageUploadResult = {
  fileId: string;
  sessionId: string;
};

export async function uploadFeedbackImage(input: {
  path: string;
  sizeBytes: number;
  nameHint?: string;
}): Promise<FeedbackImageUploadResult> {
  const compressed = await compressForUpload({
    path: input.path,
    sizeBytes: input.sizeBytes,
    nameHint: input.nameHint,
    category: 'IMAGE',
    scene: 'feedback',
  });
  const name = (
    compressed.nameHint ||
    input.nameHint ||
    compressed.path.split('/').pop() ||
    `feedback-${Date.now()}.jpg`
  ).trim();
  const classified = classifyUploadFile(name);
  if (!classified || classified.category !== 'IMAGE') {
    throw new AppError('截图仅支持 JPEG / PNG / WebP', 'VALIDATION_FAILED');
  }
  if (compressed.sizeBytes > IMAGE_MAX_BYTES) {
    throw new AppError('单张截图不能超过 10 MB', 'VALIDATION_FAILED');
  }
  const key = await newIdempotencyKey('feedback-image');
  const batchId = await newUuid();
  let sessionId = '';
  try {
    // 不传 activityId；purpose 由工单绑定写入 FEEDBACK_ATTACHMENT（上传会话 DTO 无该字段）
    const session = await uploadService.createSession(
      {
        batchId,
        category: 'IMAGE',
        originalName: name,
        mimeType: classified.mimeType,
        sizeBytes: Math.max(1, compressed.sizeBytes),
      },
      key,
    );
    sessionId = session.id || '';
    if (!session.grant) throw new AppError('未返回上传凭证，请重试', 'UPLOAD_GRANT_INVALID');
    const putTask = await putUploadObject({
      grant: session.grant,
      filePath: compressed.path,
      mimeType: classified.mimeType,
    });
    await putTask.promise;
    const completed = await uploadService.complete(session.id);
    if (!completed.fileId) throw new AppError('上传完成但未返回文件 ID', 'UPLOAD_FILE_MISSING');
    return { fileId: completed.fileId, sessionId: session.id };
  } catch (error) {
    if (sessionId) {
      try {
        await uploadService.cancel(sessionId);
      } catch {
        // best-effort
      }
    }
    throw error;
  }
}

export function mapFeedbackError(error: unknown): string {
  if (error instanceof AppError) {
    if (error.code === 'RESOURCE_NOT_FOUND' || error.code === 404) return feedbackCopy.notFound;
    if (error.code === 'FORBIDDEN' || error.code === 403) return '暂无权限';
    if (error.code === 'CONFLICT' || error.code === 409) return error.message || '状态已变更，请刷新后重试';
    if (error.code === 'VALIDATION_FAILED' || error.code === 400) return error.message || '请完善反馈信息';
    if (error.message) return error.message;
  }
  if (error instanceof Error && error.message) return error.message;
  return feedbackCopy.unavailable;
}

/** 对齐 M7-BE-02：`/api/v1/feedback/tickets` */
export const feedbackService = {
  create(input: CreateFeedbackTicketInput, key: string) {
    return request<FeedbackTicketDetail, CreateFeedbackTicketInput>({
      path: '/feedback/tickets',
      method: 'POST',
      data: input,
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    });
  },
  list(input: { page?: number; pageSize?: number; status?: string } = {}) {
    const data: { page: number; pageSize: number; status?: string } = {
      page: input.page || 1,
      pageSize: input.pageSize || 20,
    };
    if (input.status) data.status = input.status;
    return request<FeedbackTicketPage>({
      path: '/feedback/tickets',
      method: 'GET',
      data,
      showErrorToast: false,
    });
  },
  get(id: string) {
    return request<FeedbackTicketDetail>({
      path: `/feedback/tickets/${encodeURIComponent(id)}`,
      showErrorToast: false,
    });
  },
  reply(id: string, input: { body: string; attachmentFileIds?: string[] }, key: string) {
    return request<FeedbackTicketDetail, typeof input>({
      path: `/feedback/tickets/${encodeURIComponent(id)}/messages`,
      method: 'POST',
      data: input,
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    });
  },
  cancel(id: string, key: string) {
    return request<FeedbackTicketDetail>({
      path: `/feedback/tickets/${encodeURIComponent(id)}/cancel`,
      method: 'POST',
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    });
  },
  reopen(id: string, reason: string, key: string) {
    return request<FeedbackTicketDetail, { reason: string }>({
      path: `/feedback/tickets/${encodeURIComponent(id)}/reopen`,
      method: 'POST',
      data: { reason },
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    });
  },
};
