import { env } from '../config/env';
import { authStore } from '../stores/auth';
import { logger } from '../utils/logger';
import { request, AppError, type ApiEnvelope } from './http';
import type { Activity, ActivityStatus } from './activities';
import type { Group, GroupRole } from './groups';

export type BookSource = 'USER_CREATED' | 'CATALOG' | 'IMPORTED';
export type BookStatus = 'ACTIVE' | 'ARCHIVED';
/** M9-BE-05：公开状态独立于 source，不以 source 推断权限。 */
export type BookVisibility = 'PRIVATE' | 'PUBLIC';
export type BookReviewStatus = 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN';

export interface Book {
  id: string;
  title: string;
  author: string | null;
  isbn: string | null;
  coverFileId: string | null;
  /** 相对路径，如 `/api/v1/books/:id/cover`；创建者或该书所在圈有效成员可读 */
  coverUrl: string | null;
  contentFileId: string | null;
  contentText: string | null;
  source: BookSource;
  status: BookStatus;
  /** 缺省兼容旧响应，视为 PRIVATE */
  visibility?: BookVisibility;
  /** 缺省兼容旧响应，视为 NONE */
  reviewStatus?: BookReviewStatus;
  createdByUserId: string;
  createdAt: string;
  lastReadAt?: string | null;
  /** 圈子内创建的书本归属；个人书本为 null/缺省 */
  groupId?: string | null;
}

export interface ReadableBook extends Book {
  contentFile: { mimeType: string; originalName: string } | null;
}

export interface BookContentAccess {
  url: string;
  expiresAt: string;
  mimeType: string;
  originalName: string;
}

export interface BookPreviewPage {
  page: number;
  url: string;
  expiresAt: string;
}

export interface BookContentPreview {
  pageCount: number;
  pages: BookPreviewPage[];
  mimeType: string;
  originalName: string;
  truncated: boolean;
}

export function resolveBookContentUrl(url: string): string {
  return /^https?:\/\//i.test(url) ? url : `${env.apiBaseUrl.replace(/\/api\/v1\/?$/, '')}${url.startsWith('/') ? '' : '/'}${url}`;
}

export function mapPreviewPages(preview: BookContentPreview): Array<{ page: number; url: string; expiresAt: string }> {
  return (preview.pages || []).map((page) => ({
    page: page.page,
    url: resolveBookContentUrl(page.url),
    expiresAt: page.expiresAt,
  }));
}

export function previewExpiresSoon(pages: Array<{ expiresAt: string }>, skewMs = 5_000): boolean {
  if (!pages.length) return true;
  const now = Date.now();
  return pages.some((page) => {
    const at = new Date(page.expiresAt).getTime();
    return !Number.isFinite(at) || at - now <= skewMs;
  });
}

/** 公开目录条目：不含正文、文件 ID 或签名 URL。 */
export interface PublicDiscoverBook {
  id: string;
  title: string;
  author: string | null;
  isbn: string | null;
  source: BookSource;
  createdAt: string;
}

export interface PublicDiscoverBookPage {
  items: PublicDiscoverBook[];
  page: number;
  pageSize: number;
  total: number;
}

/** 选书页来源 Tab：我的 / 系统目录 / 公开网友书。 */
export type BookSelectSourceTab = 'MINE' | 'CATALOG' | 'PUBLIC';

/** 圈子书架行：契约应返回 addedByUserId；缺省时回退 createdByUserId。 */
export interface GroupShelfBook extends Book {
  addedByUserId?: string | null;
}

export interface BookPage {
  items: Book[];
  page: number;
  pageSize: number;
  total: number;
}

export interface GroupShelfBookPage {
  items: GroupShelfBook[];
  page: number;
  pageSize: number;
  total: number;
}

export interface CreateBookInput {
  title: string;
  author?: string;
  isbn?: string;
  /** 已上传 IMAGE fileId；与 coverFilePath 互斥 */
  coverFileId?: string;
  /** 本地封面路径，multipart 字段名 cover；与 coverFileId 互斥 */
  coverFilePath?: string;
  /** 已上传的 PDF / TXT / DOC / DOCX / 图片；与 contentText 互斥 */
  contentFileId?: string;
  /** 直接输入正文，最多 100000 字；与 contentFileId 互斥 */
  contentText?: string;
}

export const ACTIVITY_BOOK_BIND_LIMIT = 50;
export const BOOK_CONTENT_TEXT_MAX = 100_000;
export const BOOK_COVER_MAX_BYTES = 10 * 1024 * 1024;
const COVER_NAME_RE = /\.(png|jpe?g|webp)$/i;

const EMPTY_SHELF = '书架还是空的，添加第一本书开始共读吧。';
const EMPTY_BINDINGS = '尚未绑定书本。绑定后成员提交须选书。';
const BIND_LIMIT_HINT = '最多绑定 50 本';
const UNBIND_CONFIRM = '解绑后新打卡不能再选这本书，历史记录仍保留当时书名。确定解绑？';

export const bookCopy = {
  emptyShelf: EMPTY_SHELF,
  emptyBindings: EMPTY_BINDINGS,
  bindLimitHint: BIND_LIMIT_HINT,
  unbindConfirm: UNBIND_CONFIRM,
  createSuccess: '已添加',
  createInGroupSuccess: '已创建并加入书架',
  alreadyOnShelf: '已在书架中',
  archiveConfirm: '归档后不可再加入书架或用于新打卡，历史记录仍保留。确定归档？',
  archiveSuccess: '已归档',
  myBooksEmpty: '还没有书本，先新建一本吧。',
  personalScopeHint: '个人书本',
  groupScopeHint: '圈子书本（创建后自动加入本圈书架）',
  tabMine: '我的',
  tabCatalog: '系统',
  tabPublic: '公开',
  emptyCatalog: '暂无系统书，稍后再来看看。',
  emptyPublic: '暂无已审核公开书。',
  emptyMineSelect: '暂无可选书本，可先新建一本。',
  requestPublishConfirm: '申请后需管理员审核；通过前仅自己可用。确定申请公开？',
  requestPublishSuccess: '已提交审核',
  withdrawPublishConfirm: '撤回后他人不能新引用；你本人仍可使用。历史打卡书名快照保留。确定撤回？',
  withdrawPublishSuccess: '已撤回公开',
  publicationPending: '审核中',
  publicationApproved: '已公开',
  publicationRejected: '发布未通过',
  publicationWithdrawn: '发布已撤回',
  publicationPrivate: '私有',
  sourceMine: '我的',
  sourceCatalog: '系统',
  sourcePublic: '公开',
  sourceImported: '导入',
} as const;

export function normalizeIsbn(raw: string): string {
  return raw.replace(/[\s-]/g, '');
}

export function validateCoverLocalFile(input: {
  path?: string;
  sizeBytes?: number;
  nameHint?: string;
}): string {
  const path = (input.path || '').trim();
  if (!path) return '';
  const hint = input.nameHint || path;
  const hasKnownExt = COVER_NAME_RE.test(hint) || COVER_NAME_RE.test(path);
  const hasAnyExt = /\.[a-z0-9]+$/i.test(hint) || /\.[a-z0-9]+$/i.test(path);
  // 微信临时路径可能无后缀；有后缀时必须为 PNG/JPEG/WebP，最终由服务端校验魔数。
  if (hasAnyExt && !hasKnownExt) return '封面仅支持 PNG、JPEG、WebP';
  if (
    input.sizeBytes !== undefined &&
    (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0 || input.sizeBytes > BOOK_COVER_MAX_BYTES)
  ) {
    return '封面不能超过 10 MB';
  }
  return '';
}

export function validateCreateBookInput(input: CreateBookInput): string {
  const title = input.title.trim();
  if (!title) return '请填写书名';
  if (Array.from(title).length > 100) return '书名最多 100 字';
  const author = (input.author || '').trim();
  if (Array.from(author).length > 100) return '作者最多 100 字';
  const isbnRaw = (input.isbn || '').trim();
  if (isbnRaw) {
    if (!/^[\d-]+$/.test(isbnRaw)) return 'ISBN 格式不正确';
    const digits = normalizeIsbn(isbnRaw);
    if (digits.length !== 10 && digits.length !== 13) return 'ISBN 格式不正确';
    if (!/^\d+$/.test(digits)) return 'ISBN 格式不正确';
  }

  const coverFileId = (input.coverFileId || '').trim();
  const coverFilePath = (input.coverFilePath || '').trim();
  if (coverFileId && coverFilePath) return '封面文件与封面 ID 不能同时提交';
  const coverError = validateCoverLocalFile({ path: coverFilePath });
  if (coverError) return coverError;

  const contentFileId = (input.contentFileId || '').trim();
  const hasContentTextField = input.contentText !== undefined;
  const contentText = (input.contentText || '').trim();
  if (hasContentTextField && !contentText) return '书本内容不能为空';
  if (contentText && Array.from(contentText).length > BOOK_CONTENT_TEXT_MAX) {
    return `书本内容最多 ${BOOK_CONTENT_TEXT_MAX} 字`;
  }
  if (contentText && contentFileId) return '文件内容与文本不能同时提交';
  return '';
}

/** Absolute URL for authenticated cover download (creator only). */
export function resolveBookCoverUrl(coverUrl: string | null | undefined): string {
  const raw = (coverUrl || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return raw;
  const origin = env.apiBaseUrl.replace(/\/api\/v1\/?$/, '');
  return `${origin}${raw.startsWith('/') ? '' : '/'}${raw}`;
}

export function downloadBookCover(coverUrl: string): Promise<string> {
  const absolute = resolveBookCoverUrl(coverUrl);
  if (!absolute) return Promise.reject(new AppError('无封面', 'RESOURCE_NOT_FOUND'));
  const token = authStore.getState().accessToken;
  return new Promise((resolve, reject) => {
    wx.downloadFile({
      url: absolute,
      header: token ? { Authorization: `Bearer ${token}` } : {},
      success: (result) => {
        if (result.statusCode === 200) {
          resolve(result.tempFilePath);
          return;
        }
        if (result.statusCode === 401) {
          reject(new AppError('登录状态已失效，请重新登录', 'SESSION_INVALID'));
          return;
        }
        reject(new AppError('封面加载失败', result.statusCode || 'DOWNLOAD_FAILED'));
      },
      fail: () => reject(new AppError('网络异常，封面加载失败', 'NETWORK_ERROR')),
    });
  });
}

function createBookFormData(input: Omit<CreateBookInput, 'coverFilePath'>): Record<string, string> {
  const form: Record<string, string> = { title: input.title.trim() };
  const author = (input.author || '').trim();
  if (author) form.author = author;
  const isbn = (input.isbn || '').trim();
  if (isbn) form.isbn = isbn;
  const coverFileId = (input.coverFileId || '').trim();
  if (coverFileId) form.coverFileId = coverFileId;
  const contentFileId = (input.contentFileId || '').trim();
  if (contentFileId) form.contentFileId = contentFileId;
  if (input.contentText !== undefined) form.contentText = input.contentText.trim();
  return form;
}

function parseUploadEnvelope<T>(raw: string, statusCode: number): T {
  let envelope: ApiEnvelope<T> | undefined;
  try {
    envelope = JSON.parse(raw) as ApiEnvelope<T>;
  } catch (_error) {
    throw new AppError(
      statusCode >= 200 && statusCode < 300 ? '响应解析失败' : '服务暂时不可用，请稍后重试',
      statusCode || 'UNKNOWN',
    );
  }
  const requestId = envelope.requestId;
  if (statusCode === 401) {
    throw new AppError(envelope.message || '身份验证失败，请重试', envelope.code || 'SESSION_INVALID', requestId);
  }
  if (statusCode < 200 || statusCode >= 300) {
    throw new AppError(envelope.message || '服务暂时不可用，请稍后重试', envelope.code || statusCode, requestId);
  }
  if (envelope.code !== 0 && envelope.code !== '0' && envelope.code !== 'OK') {
    throw new AppError(envelope.message || '操作失败，请稍后重试', envelope.code, requestId);
  }
  return envelope.data;
}

async function createBookWithCover(
  path: string,
  input: Omit<CreateBookInput, 'coverFilePath'>,
  coverFilePath: string,
  key: string,
): Promise<Book> {
  const accessToken = authStore.getState().accessToken;
  const header: Record<string, string> = { 'Idempotency-Key': key };
  if (accessToken) header.Authorization = `Bearer ${accessToken}`;

  return new Promise<Book>((resolve, reject) => {
    wx.uploadFile({
      url: `${env.apiBaseUrl}${path}`,
      filePath: coverFilePath,
      name: 'cover',
      formData: createBookFormData(input),
      header,
      timeout: Math.max(env.requestTimeout, 60_000),
      success: (response) => {
        try {
          resolve(parseUploadEnvelope<Book>(response.data, response.statusCode));
        } catch (error) {
          reject(error);
        }
      },
      fail: (error) => {
        const isTimeout = /timeout/i.test(error.errMsg || '');
        logger.error('book cover upload failed', { error: error.errMsg });
        reject(new AppError(isTimeout ? '请求超时，请稍后重试' : '网络连接异常，请检查网络', isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR'));
      },
    });
  });
}

function normalizeCreatePayload(input: CreateBookInput): {
  coverFilePath: string;
  payload: Omit<CreateBookInput, 'coverFilePath'>;
} {
  return {
    coverFilePath: (input.coverFilePath || '').trim(),
    payload: {
      title: input.title.trim(),
      author: (input.author || '').trim() || undefined,
      isbn: (input.isbn || '').trim() || undefined,
      coverFileId: (input.coverFileId || '').trim() || undefined,
      contentFileId: (input.contentFileId || '').trim() || undefined,
      contentText: input.contentText !== undefined ? input.contentText.trim() : undefined,
    },
  };
}

export function isGroupOwnedBook(book: Pick<Book, 'groupId'>): boolean {
  return Boolean((book.groupId || '').trim());
}

export function bookVisibilityOf(book: Pick<Book, 'visibility'>): BookVisibility {
  return book.visibility === 'PUBLIC' ? 'PUBLIC' : 'PRIVATE';
}

export function bookReviewStatusOf(book: Pick<Book, 'reviewStatus'>): BookReviewStatus {
  const status = book.reviewStatus;
  if (
    status === 'PENDING' ||
    status === 'APPROVED' ||
    status === 'REJECTED' ||
    status === 'WITHDRAWN'
  ) {
    return status;
  }
  return 'NONE';
}

export function isPublicDiscoverable(
  book: Pick<Book, 'status' | 'visibility' | 'reviewStatus'>,
): boolean {
  return (
    book.status === 'ACTIVE' &&
    bookVisibilityOf(book) === 'PUBLIC' &&
    bookReviewStatusOf(book) === 'APPROVED'
  );
}

/** 选书/列表用来源标签：系统 / 公开 / 我的（本人 USER_CREATED）/ 导入。 */
export function bookSourceLabel(
  book: Pick<Book, 'source'>,
  options?: { currentUserId?: string; createdByUserId?: string | null },
): string {
  if (book.source === 'CATALOG') return bookCopy.sourceCatalog;
  if (book.source === 'IMPORTED') return bookCopy.sourceImported;
  const ownerId = (options?.createdByUserId || '').trim();
  const selfId = (options?.currentUserId || '').trim();
  if (ownerId && selfId && ownerId === selfId) return bookCopy.sourceMine;
  // 公开目录中的网友书，或他人创建的 USER_CREATED
  return bookCopy.sourcePublic;
}

export function publicationStatusLabel(
  book: Pick<Book, 'source' | 'status' | 'visibility' | 'reviewStatus'>,
): string {
  if (book.source === 'CATALOG') return bookCopy.publicationApproved;
  if (book.status === 'ARCHIVED') return '已归档';
  const review = bookReviewStatusOf(book);
  if (review === 'PENDING') return bookCopy.publicationPending;
  if (review === 'APPROVED' && bookVisibilityOf(book) === 'PUBLIC') {
    return bookCopy.publicationApproved;
  }
  if (review === 'REJECTED') return bookCopy.publicationRejected;
  if (review === 'WITHDRAWN') return bookCopy.publicationWithdrawn;
  return bookCopy.publicationPrivate;
}

/** 作者可对本人非圈属、非系统、ACTIVE 书申请公开（PENDING/APPROVED 不可再申请）。 */
export function canRequestPublication(
  book: Pick<Book, 'source' | 'status' | 'groupId' | 'createdByUserId' | 'reviewStatus'>,
  currentUserId: string,
): boolean {
  if (!currentUserId || book.createdByUserId !== currentUserId) return false;
  if (book.source === 'CATALOG' || book.source === 'IMPORTED') return false;
  if (isGroupOwnedBook(book)) return false;
  if (book.status !== 'ACTIVE') return false;
  const review = bookReviewStatusOf(book);
  return review === 'NONE' || review === 'REJECTED' || review === 'WITHDRAWN';
}

/** 作者可撤回 PENDING/APPROVED/REJECTED 等非 WITHDRAWN 的公开流程；已撤回幂等由服务端处理，前端仅对有意义状态展示。 */
export function canWithdrawPublication(
  book: Pick<Book, 'source' | 'status' | 'groupId' | 'createdByUserId' | 'visibility' | 'reviewStatus'>,
  currentUserId: string,
): boolean {
  if (!currentUserId || book.createdByUserId !== currentUserId) return false;
  if (book.source === 'CATALOG' || book.source === 'IMPORTED') return false;
  if (isGroupOwnedBook(book)) return false;
  if (book.status !== 'ACTIVE') return false;
  const review = bookReviewStatusOf(book);
  return review === 'PENDING' || review === 'APPROVED' || review === 'REJECTED';
}

export function publicDiscoverToBook(item: PublicDiscoverBook): Book {
  return {
    id: item.id,
    title: item.title,
    author: item.author,
    isbn: item.isbn,
    coverFileId: null,
    coverUrl: null,
    contentFileId: null,
    contentText: null,
    source: item.source,
    status: 'ACTIVE',
    visibility: 'PUBLIC',
    reviewStatus: 'APPROVED',
    createdByUserId: '',
    createdAt: item.createdAt,
    groupId: null,
  };
}

/** 首页/推荐页：系统目录 + 已审公开书（discover/public）。 */
export async function listRecommendedBooks(
  page = 1,
  pageSize = 20,
  title?: string,
): Promise<{ items: Book[]; page: number; pageSize: number; total: number }> {
  const result = await bookService.listPublicDiscover(page, pageSize, title);
  return {
    items: result.items.map(publicDiscoverToBook),
    page: result.page,
    pageSize: result.pageSize,
    total: result.total,
  };
}

export function formatBookMeta(
  book: Pick<Book, 'author' | 'isbn' | 'status' | 'source' | 'visibility' | 'reviewStatus'>,
  options?: { currentUserId?: string; createdByUserId?: string | null; includeSource?: boolean },
): string {
  const parts: string[] = [];
  if (options?.includeSource) {
    parts.push(
      bookSourceLabel(book, {
        currentUserId: options?.currentUserId,
        createdByUserId: options?.createdByUserId ?? (book as Book).createdByUserId,
      }),
    );
  }
  if (book.author) parts.push(book.author);
  if (book.isbn) parts.push(`ISBN ${book.isbn}`);
  if (book.status === 'ARCHIVED') parts.push('已归档');
  else {
    const pub = publicationStatusLabel(book);
    if (pub !== bookCopy.publicationPrivate || book.source === 'CATALOG') {
      // 私有默认不重复刷「私有」；有审核态或系统书时展示
      if (pub !== bookCopy.publicationPrivate) parts.push(pub);
    }
  }
  return parts.join(' · ');
}

/** 打卡页选书门禁：仅 ACTIVE 绑定计入必选。列表接口失败须由调用方失败关闭，不得降级为零绑定。 */
export function resolveBookBindingGate(
  page: Pick<BookPage, 'items' | 'total'>,
): { activeCount: number; bookRequired: boolean } {
  const activeCount = page.items.filter((book) => book.status === 'ACTIVE').length;
  if (activeCount >= 1) return { activeCount, bookRequired: true };
  // total>0 但本页无条目：视为未完整拉到绑定，失败关闭为必选，避免漏传 bookId
  if (page.total > 0 && page.items.length === 0) {
    return { activeCount: 0, bookRequired: true };
  }
  return { activeCount: 0, bookRequired: false };
}

export function isActiveGroupMember(
  group: Pick<Group, 'myRole' | 'status' | 'myMemberStatus'>,
): boolean {
  if (!group.myRole || group.status === 'DISSOLVED') return false;
  if (group.myMemberStatus && group.myMemberStatus !== 'ACTIVE') return false;
  return true;
}

export function canViewGroupBookshelf(
  group: Pick<Group, 'myRole' | 'status' | 'myMemberStatus'>,
): boolean {
  return isActiveGroupMember(group);
}

export function canAddGroupBook(
  group: Pick<Group, 'myRole' | 'status' | 'myMemberStatus'>,
): boolean {
  return isActiveGroupMember(group);
}

export function shelfAdderUserId(
  book: Pick<Book, 'createdByUserId'> & { addedByUserId?: string | null },
): string {
  return (book.addedByUserId || book.createdByUserId || '').trim();
}

export function canRemoveGroupBook(
  group: Pick<Group, 'myRole' | 'status' | 'myMemberStatus'>,
  book: Pick<Book, 'createdByUserId'> & { addedByUserId?: string | null },
  currentUserId: string,
): boolean {
  if (!isActiveGroupMember(group) || !currentUserId) return false;
  const role = group.myRole as GroupRole | undefined;
  if (role === 'OWNER' || role === 'ADMIN') return true;
  return shelfAdderUserId(book) === currentUserId;
}

export function canArchiveBook(
  book: Pick<Book, 'createdByUserId' | 'status'>,
  currentUserId: string,
): boolean {
  return Boolean(currentUserId) && book.createdByUserId === currentUserId && book.status === 'ACTIVE';
}

export function canViewActivityBooks(activity: Pick<Activity, 'type'>): boolean {
  return activity.type === 'CHECKIN';
}

export function canManageActivityBooks(
  activity: Pick<Activity, 'type' | 'status' | 'capabilities'>,
): boolean {
  if (activity.type !== 'CHECKIN') return false;
  if (!activity.capabilities?.canManage) return false;
  return activity.status === 'DRAFT' || activity.status === 'PUBLISHED';
}

export function activityBooksReadOnly(
  activity: Pick<Activity, 'type' | 'status' | 'capabilities'>,
): boolean {
  if (activity.type !== 'CHECKIN') return true;
  const ended: ActivityStatus[] = ['ENDED', 'ARCHIVED'];
  return ended.includes(activity.status) || !activity.capabilities?.canManage;
}

export function mapBookError(error: unknown): string {
  if (error instanceof AppError) {
    if (error.code === 'RESOURCE_NOT_FOUND') return '资源不存在或无权访问';
    if (error.code === 'FORBIDDEN') return '当前角色无权执行此操作';
    if (error.code === 'CONFLICT') return '状态已变化，请刷新后重试';
    if (error.code === 'VALIDATION_FAILED') return error.message || '请检查填写内容';
    return error.message;
  }
  return '操作失败，请检查网络后重试';
}

/** M9-READ：页内阅读 / 边看边录文案。同屏主路径为预览图流；系统查看器仅失败降级。 */
export const readerCopy = {
  emptyContent: '本书暂无正文，仍可录音打卡。',
  previewLoading: '正在生成页内预览…',
  previewUnavailable: '预览暂不可用',
  previewFailed: '预览加载失败',
  previewTruncated: '仅展示前若干页预览',
  openSystemViewer: '用系统查看器打开',
  openDocInterruptConfirm: '打开系统文档可能中断当前录音，是否继续？',
  openDocInterruptTitle: '打开系统文档',
  /** 仅降级旁注，预览成功时不展示 */
  systemDocFallbackHint: '页内预览不可用时可改用系统查看器（可能中断录音）',
} as const;

/** PDF/DOC/DOCX：走同屏预览图流（非 openDocument 主路径）。 */
export function isSystemDocumentContent(
  file?: { mimeType?: string | null; originalName?: string | null } | null,
): boolean {
  if (!file) return false;
  const mime = (file.mimeType || '').toLowerCase();
  if (
    mime.includes('pdf') ||
    mime.includes('msword') ||
    mime.includes('wordprocessingml') ||
    mime.includes('officedocument.wordprocessingml')
  ) {
    return true;
  }
  const name = (file.originalName || '').toLowerCase();
  return name.endsWith('.pdf') || name.endsWith('.doc') || name.endsWith('.docx');
}

export function mapBookPreviewError(error: unknown): string {
  if (error instanceof AppError) {
    if (error.code === 'PREVIEW_UNAVAILABLE') return readerCopy.previewUnavailable;
    if (error.code === 'RESOURCE_NOT_FOUND') return '无法打开图书';
    if (error.code === 'VALIDATION_FAILED') return error.message || '不支持预览该文件类型';
    return error.message || readerCopy.previewFailed;
  }
  return readerCopy.previewFailed;
}

function pageQuery(page = 1, pageSize = 20, title?: string, sort?: 'RECENT_READ'): string {
  const parts = [`page=${page}`, `pageSize=${pageSize}`];
  if (title?.trim()) parts.push(`title=${encodeURIComponent(title.trim())}`);
  if (sort) parts.push(`sort=${sort}`);
  return parts.join('&');
}

export const bookService = {
  personalReadingContext: (bookId: string) =>
    request<{ activityId: string; minDurationMs: number; maxDurationMs: number }>({
      path: `/books/${encodeURIComponent(bookId)}/personal-reading/context`,
      method: 'POST',
      showErrorToast: false,
    }),
  read: (id: string) => request<ReadableBook>({ path: `/books/${encodeURIComponent(id)}/read`, showErrorToast: false }),
  contentAccess: (id: string) => request<BookContentAccess>({ path: `/books/${encodeURIComponent(id)}/content/access`, method: 'POST', showErrorToast: false }),
  contentPreview: (id: string) =>
    request<BookContentPreview>({
      path: `/books/${encodeURIComponent(id)}/content/preview`,
      method: 'POST',
      showErrorToast: false,
    }),
  /** 创建个人书本；无需 activityId / groupId。 */
  create: async (input: CreateBookInput, key: string): Promise<Book> => {
    const { coverFilePath, payload } = normalizeCreatePayload(input);
    if (coverFilePath) {
      return createBookWithCover('/books', payload, coverFilePath, key);
    }
    return request<Book, Omit<CreateBookInput, 'coverFilePath'>>({
      path: '/books',
      method: 'POST',
      data: payload,
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    });
  },

  /** 在圈子中创建书本并自动加入该圈书架；仅有效圈成员。 */
  createInGroup: async (groupId: string, input: CreateBookInput, key: string): Promise<Book> => {
    const { coverFilePath, payload } = normalizeCreatePayload(input);
    const path = `/groups/${encodeURIComponent(groupId)}/books/create`;
    if (coverFilePath) {
      return createBookWithCover(path, payload, coverFilePath, key);
    }
    return request<Book, Omit<CreateBookInput, 'coverFilePath'>>({
      path,
      method: 'POST',
      data: payload,
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    });
  },

  listMine: (page = 1, pageSize = 20, title?: string, sort?: 'RECENT_READ') =>
    request<BookPage>({
      path: `/books?${pageQuery(page, pageSize, title, sort)}`,
      showErrorToast: false,
    }),

  /** 契约暂无 GET /books/:id；从本人书本列表按 id 查找（含正文）。 */
  getMineById: async (id: string): Promise<Book> => {
    const bookId = (id || '').trim();
    if (!bookId) {
      return Promise.reject(new AppError('缺少书本 ID', 'VALIDATION_FAILED'));
    }
    let page = 1;
    let total = Infinity;
    while ((page - 1) * 50 < total && page <= 20) {
      const result = await bookService.listMine(page, 50, undefined, 'RECENT_READ');
      total = result.total || 0;
      const hit = (result.items || []).find((item) => item.id === bookId);
      if (hit) return hit;
      if (!result.items?.length) break;
      page += 1;
    }
    return Promise.reject(new AppError('资源不存在或无权访问', 'RESOURCE_NOT_FOUND'));
  },

  /** 公开目录：仅 ACTIVE+PUBLIC+APPROVED；含系统书与已审网友书。 */
  listPublicDiscover: (page = 1, pageSize = 20, title?: string) =>
    request<PublicDiscoverBookPage>({
      path: `/books/discover/public?${pageQuery(page, pageSize, title)}`,
      showErrorToast: false,
    }),

  requestPublication: (id: string) =>
    request<Book>({
      path: `/books/${encodeURIComponent(id)}/publication-request`,
      method: 'POST',
      showErrorToast: false,
    }),

  withdrawPublication: (id: string) =>
    request<Book>({
      path: `/books/${encodeURIComponent(id)}/withdraw-publication`,
      method: 'POST',
      showErrorToast: false,
    }),

  archive: (id: string) =>
    request<Book>({
      path: `/books/${encodeURIComponent(id)}/archive`,
      method: 'POST',
      showErrorToast: false,
    }),

  listGroup: (groupId: string, page = 1, pageSize = 20) =>
    request<GroupShelfBookPage>({
      path: `/groups/${encodeURIComponent(groupId)}/books?${pageQuery(page, pageSize)}`,
      showErrorToast: false,
    }),

  /** 将本人 ACTIVE 个人书加入圈子书架；圈子归属书不可再加到其他圈。 */
  addToGroup: (groupId: string, bookId: string) =>
    request<Book, { bookId: string }>({
      path: `/groups/${encodeURIComponent(groupId)}/books`,
      method: 'POST',
      data: { bookId },
      showErrorToast: false,
    }),

  removeFromGroup: (groupId: string, bookId: string) =>
    request<{ removed: boolean }>({
      path: `/groups/${encodeURIComponent(groupId)}/books/${encodeURIComponent(bookId)}`,
      method: 'DELETE',
      showErrorToast: false,
    }),

  listActivity: (activityId: string, page = 1, pageSize = 20) =>
    request<BookPage>({
      path: `/activities/${encodeURIComponent(activityId)}/books?${pageQuery(page, pageSize)}`,
      showErrorToast: false,
    }),

  bindActivity: (activityId: string, bookId: string) =>
    request<Book, { bookId: string }>({
      path: `/activities/${encodeURIComponent(activityId)}/books`,
      method: 'POST',
      data: { bookId },
      showErrorToast: false,
    }),

  unbindActivity: (activityId: string, bookId: string) =>
    request<{ removed: boolean }>({
      path: `/activities/${encodeURIComponent(activityId)}/books/${encodeURIComponent(bookId)}`,
      method: 'DELETE',
      showErrorToast: false,
    }),
};
