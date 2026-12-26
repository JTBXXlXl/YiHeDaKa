import { captureAccountCacheScope, onAccountCacheReset } from '../utils/account-cache';
import { request, AppError } from './http';
import {
  type FeedbackCategory,
  type FeedbackPriority,
  type FeedbackStatus,
  type FeedbackTicketDetail,
  type FeedbackTicketPage,
  type FeedbackTicketSummary,
  feedbackCategoryLabel,
  feedbackPriorityLabel,
  feedbackStatusLabel,
} from './feedback';
import type { ContentReport, ReportAction } from './content-reports';
import type { Book } from './books';

/** 与 M7-PM-02 R6 对齐 */
export type PlatformRole = 'PLATFORM_SUPPORT' | 'PLATFORM_MODERATOR' | 'PLATFORM_SUPER';

export type PlatformMenuKey = 'tickets' | 'reports' | 'books' | 'help' | 'exports';

export interface PlatformMenuItem {
  key: PlatformMenuKey;
  title: string;
  desc: string;
  route: string;
}

export interface PlatformRolesPayload {
  roles?: PlatformRole[] | string[];
  items?: PlatformRole[] | string[];
}

export interface StaffTicketFilters {
  page?: number;
  pageSize?: number;
  status?: FeedbackStatus | string;
  priority?: FeedbackPriority | string;
  assigneeId?: string;
  unassignedOnly?: boolean;
  overdueFirstResponse?: boolean;
  category?: FeedbackCategory | string;
  q?: string;
}

export interface StaffReplyInput {
  body: string;
  internal?: boolean;
  attachmentFileIds?: string[];
}

export interface StaffTicketActionInput {
  note?: string;
  reason?: string;
  priority?: FeedbackPriority | string;
  assigneeId?: string | null;
  resolution?: string;
}

export type StaffBookReviewItem = Book;

export interface StaffBookReviewPage {
  items: StaffBookReviewItem[];
  total: number;
  page: number;
  pageSize: number;
}

export const platformCopy = {
  entryTitle: '平台运营',
  hubLead: '按角色处理审核与内容；无独立 Web 后台。',
  noPermission: '无权限',
  emptyRoles: '当前账号没有平台运营角色',
  emptyTickets: '暂无待处理工单',
  emptyReports: '暂无平台举报',
  emptyBooks: '暂无待审公开书',
  emptyHelp: '暂无帮助文章',
  internalOnly: '仅同事可见',
  claim: '领取工单',
  reply: '公开回复',
  internalNote: '内部备注',
  waitingUser: '转待用户补充',
  resolve: '标记已解决',
  close: '关闭工单',
  reopen: '重开',
  setPriority: '调整优先级',
} as const;

const ROLE_SET = new Set<string>(['PLATFORM_SUPPORT', 'PLATFORM_MODERATOR', 'PLATFORM_SUPER']);

export function normalizePlatformRoles(raw?: PlatformRolesPayload | PlatformRole[] | string[] | null): PlatformRole[] {
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray(raw?.roles)
      ? raw!.roles!
      : Array.isArray(raw?.items)
        ? raw!.items!
        : [];
  const unique = new Set<PlatformRole>();
  list.forEach((item) => {
    const role = String(item || '').toUpperCase() as PlatformRole;
    if (ROLE_SET.has(role)) unique.add(role);
  });
  return Array.from(unique);
}

export function hasAnyPlatformRole(roles?: PlatformRole[] | null): boolean {
  return (roles || []).length > 0;
}

export function hasPlatformRole(roles: PlatformRole[] | null | undefined, role: PlatformRole): boolean {
  return (roles || []).includes(role);
}

export function canHandleTickets(roles?: PlatformRole[] | null): boolean {
  return hasPlatformRole(roles, 'PLATFORM_SUPPORT') || hasPlatformRole(roles, 'PLATFORM_SUPER');
}

export function canModerateReports(roles?: PlatformRole[] | null): boolean {
  return hasPlatformRole(roles, 'PLATFORM_MODERATOR') || hasPlatformRole(roles, 'PLATFORM_SUPER');
}

export function canReviewPublicBooks(_roles?: PlatformRole[] | null): boolean {
  // 2026-12-17：小程序及 staff 书籍接口均已停用。
  return false;
}

export function canManageHelp(roles?: PlatformRole[] | null): boolean {
  return hasPlatformRole(roles, 'PLATFORM_SUPER');
}

export function platformRoleLabel(role?: string | null): string {
  const key = String(role || '').toUpperCase();
  if (key === 'PLATFORM_SUPPORT') return '客服';
  if (key === 'PLATFORM_MODERATOR') return '审核';
  if (key === 'PLATFORM_SUPER') return '运营超管';
  return role || '';
}

export function buildPlatformMenus(roles?: PlatformRole[] | null): PlatformMenuItem[] {
  const menus: PlatformMenuItem[] = [];
  if (canModerateReports(roles)) {
    menus.push({
      key: 'reports',
      title: '内容举报',
      desc: '平台级举报审核队列',
      route: '/pages/platform-reports/index',
    });
  }
  if (canReviewPublicBooks(roles)) {
    menus.push({
      key: 'books',
      title: '公开书审核',
      desc: '通过或驳回公开申请',
      route: '/pages/platform-books/index',
    });
  }
  if (canManageHelp(roles)) {
    menus.push({
      key: 'help',
      title: '帮助内容',
      desc: '草稿、发布与下架',
      route: '/pages/platform-help/index',
    });
  }
  return menus;
}

export { feedbackCategoryLabel, feedbackPriorityLabel, feedbackStatusLabel };

export function mapPlatformError(error: unknown): string {
  if (error instanceof AppError) {
    if (error.code === 'FORBIDDEN' || error.code === 403) return platformCopy.noPermission;
    if (error.code === 'RESOURCE_NOT_FOUND' || error.code === 404) return error.message || '资源不存在或无权查看';
    if (error.code === 'CONFLICT' || error.code === 409) return error.message || '状态已变更，请刷新';
    if (error.message) return error.message;
  }
  if (error instanceof Error && error.message) return error.message;
  return '运营服务暂时不可用';
}

type RolesCache = { roles: PlatformRole[]; at: number; scope: ReturnType<typeof captureAccountCacheScope> };
const cachedRoles = new Map<string, RolesCache>();
let generation = 0;
let sequence = 0;
let flight: { scope: ReturnType<typeof captureAccountCacheScope>; generation: number; id: number; promise: Promise<PlatformRole[]> } | null = null;
const CACHE_MS = 30_000;

export function clearPlatformRolesCache(): void {
  generation++;
  cachedRoles.clear();
  flight = null;
}
onAccountCacheReset(clearPlatformRolesCache);

export async function loadPlatformRoles(force = false): Promise<PlatformRole[]> {
  const scope = captureAccountCacheScope();
  if (!scope) return [];
  const cached = cachedRoles.get(scope.userId);
  if (!force && cached?.scope === scope && Date.now() - cached.at < CACHE_MS) return [...cached.roles];
  if (!force && flight?.scope === scope && flight.generation === generation) return [...await flight.promise];
  if (force) cachedRoles.delete(scope.userId);
  const revision = generation;
  const id = ++sequence;
  const assertCurrent = () => {
    if (scope !== captureAccountCacheScope()) throw new AppError('登录身份已变更，请重新操作', 'SESSION_CHANGED');
    if (revision !== generation || id !== sequence) throw new AppError('权限缓存已失效，请重新获取', 'CACHE_INVALIDATED');
  };
  const promise = (async () => {
    let roles: PlatformRole[];
    try {
      const payload = await request<PlatformRolesPayload | PlatformRole[]>({ path: '/me/platform-roles', showErrorToast: false });
      assertCurrent();
      roles = normalizePlatformRoles(payload);
    } catch (error) {
      assertCurrent();
      if (error instanceof AppError && (error.code === 404 || error.code === 'RESOURCE_NOT_FOUND')) roles = [];
      else throw error;
    }
    cachedRoles.set(scope.userId, { roles: [...roles], at: Date.now(), scope });
    return roles;
  })();
  const currentFlight = { scope, generation: revision, id, promise };
  flight = currentFlight;
  try { return [...await promise]; }
  finally { if (flight === currentFlight) flight = null; }
}

export const staffService = {
  listTickets(filters: StaffTicketFilters = {}) {
    return request<FeedbackTicketPage>({
      path: '/staff/feedback/tickets',
      method: 'GET',
      data: {
        page: filters.page || 1,
        pageSize: filters.pageSize || 20,
        status: filters.status || undefined,
        priority: filters.priority || undefined,
        assigneeId: filters.assigneeId || undefined,
        unassignedOnly: filters.unassignedOnly || undefined,
        overdueFirstResponse: filters.overdueFirstResponse || undefined,
        category: filters.category || undefined,
        q: filters.q || undefined,
      },
      showErrorToast: false,
    });
  },
  getTicket(id: string) {
    return request<FeedbackTicketDetail>({
      path: `/staff/feedback/tickets/${encodeURIComponent(id)}`,
      showErrorToast: false,
    });
  },
  claim(id: string, key: string) {
    return request<FeedbackTicketDetail>({
      path: `/staff/feedback/tickets/${encodeURIComponent(id)}/claim`,
      method: 'POST',
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    });
  },
  /** 公开回复；对齐 BE-03 `POST .../reply`（响应为消息，写完后拉详情） */
  async reply(id: string, input: StaffReplyInput, key: string) {
    await request<{ id: string; senderType: string; body: string }, { body: string; attachmentFileIds?: string[] }>({
      path: `/staff/feedback/tickets/${encodeURIComponent(id)}/reply`,
      method: 'POST',
      data: {
        body: input.body,
        attachmentFileIds: input.attachmentFileIds,
      },
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    });
    return staffService.getTicket(id);
  },
  /** 内部备注；对齐 BE-03 `POST .../notes`（用户详情不可见） */
  async note(id: string, body: string, key: string) {
    await request<{ id: string; senderType: string; body: string }, { body: string }>({
      path: `/staff/feedback/tickets/${encodeURIComponent(id)}/notes`,
      method: 'POST',
      data: { body },
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    });
    return staffService.getTicket(id);
  },
  setPriority(id: string, priority: FeedbackPriority | string, key: string) {
    return request<FeedbackTicketDetail, { priority: string }>({
      path: `/staff/feedback/tickets/${encodeURIComponent(id)}/priority`,
      method: 'POST',
      data: { priority },
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    });
  },
  waitingUser(id: string, key: string, _note?: string) {
    return request<FeedbackTicketDetail>({
      path: `/staff/feedback/tickets/${encodeURIComponent(id)}/wait-user`,
      method: 'POST',
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    });
  },
  resolve(id: string, key: string, resolution?: string) {
    return request<FeedbackTicketDetail, StaffTicketActionInput>({
      path: `/staff/feedback/tickets/${encodeURIComponent(id)}/resolve`,
      method: 'POST',
      data: resolution ? { resolution } : {},
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    });
  },
  close(id: string, key: string, reason?: string) {
    return request<FeedbackTicketDetail, StaffTicketActionInput>({
      path: `/staff/feedback/tickets/${encodeURIComponent(id)}/close`,
      method: 'POST',
      data: reason ? { reason } : {},
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    });
  },
  reopen(id: string, reason: string, key: string) {
    return request<FeedbackTicketDetail, { reason: string }>({
      path: `/staff/feedback/tickets/${encodeURIComponent(id)}/reopen`,
      method: 'POST',
      data: { reason },
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    });
  },
  listReports(input: { page?: number; pageSize?: number; status?: string } = {}) {
    return request<{ items: ContentReport[]; total: number; page: number; pageSize: number }>({
      path: '/staff/content-reports',
      method: 'GET',
      data: {
        page: input.page || 1,
        pageSize: input.pageSize || 20,
        status: input.status || undefined,
      },
      showErrorToast: false,
    });
  },
  /** 审核仍走既有用户路径；平台 MODERATOR/SUPER 可写（BE-03） */
  reviewReport(
    id: string,
    body: { status: 'IN_REVIEW' | 'RESOLVED' | 'REJECTED'; action?: ReportAction; resolution?: string },
    key: string,
  ) {
    return request<ContentReport, typeof body>({
      path: `/content-reports/${encodeURIComponent(id)}/review`,
      method: 'POST',
      data: body,
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    });
  },
  /**
   * 待审公开书列表：BE-03 仅交付 `POST /staff/books/:id/review`，无 staff 列表。
   * 暂走过渡 admin 列表不可用时由页面空态/错误提示；联调记 soft。
   */
  listBookReviews(input: { page?: number; pageSize?: number; status?: string } = {}) {
    return request<StaffBookReviewPage>({
      path: '/staff/books/reviews',
      method: 'GET',
      data: {
        page: input.page || 1,
        pageSize: input.pageSize || 20,
        status: input.status || 'PENDING',
      },
      showErrorToast: false,
    });
  },
  reviewBook(
    id: string,
    body: { decision: 'APPROVED' | 'REJECTED' | 'APPROVE' | 'REJECT'; reason?: string },
    key: string,
  ) {
    const raw = String(body.decision || '').toUpperCase();
    const decision = raw === 'APPROVED' || raw === 'APPROVE' ? 'APPROVE' : 'REJECT';
    return request<StaffBookReviewItem, { decision: 'APPROVE' | 'REJECT'; reason?: string }>({
      path: `/staff/books/${encodeURIComponent(id)}/review`,
      method: 'POST',
      data: {
        decision,
        reason: body.reason,
      },
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    });
  },
};

export type { FeedbackTicketSummary, FeedbackTicketDetail };
