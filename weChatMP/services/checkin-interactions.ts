import { request, AppError } from './http';
import { interactionCopy } from './activities';
import {
  AVATAR_FALLBACK,
  avatarNameInitial,
  isRealAvatarSrc,
  pickAvatarRaw,
  resolveUserAvatarSrc,
} from './profile-media';

/** 评论附件元数据（与打卡 HistoryFile 同形；本地定义避免循环依赖） */
export interface InteractionFile {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  category: string;
  status: string;
  videoDurationMs?: number | null;
  audioDurationMs?: number | null;
  coverStatus?: string | null;
}

export interface InteractionAudio {
  fileId: string;
  durationMs: number;
  canPlay: boolean;
}

function formatDurationMs(ms: number): string {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const mm = Math.floor(total / 60);
  const ss = total % 60;
  return `${mm}:${String(ss).padStart(2, '0')}`;
}

export interface InteractionRecord {
  id: string;
  authorId: string;
  content: string;
  createdAt: string;
  parentId?: string | null;
  rootId?: string | null;
  /** 评论/点评附件（与打卡 version.files 同形） */
  files?: InteractionFile[] | null;
  fileIds?: string[] | null;
  audio?: InteractionAudio | null;
  /** 后端可选：作者昵称 / 头像短链或 fileId */
  authorNickname?: string | null;
  nickname?: string | null;
  avatarUrl?: string | null;
  authorAvatarUrl?: string | null;
  avatar_url?: string | null;
  author_avatar_url?: string | null;
  avatar_file_id?: string | null;
}

export interface InteractionComposePayload {
  content: string;
  parentId?: string;
  fileIds?: string[];
  batchId?: string;
}

export interface InteractionFileView extends InteractionFile {
  sizeLabel: string;
  previewUrl: string;
  categoryLabel: string;
  detailHint: string;
  isImage: boolean;
  isVideo: boolean;
  isAudio: boolean;
}

export interface InteractionDetail {
  likeCount: number;
  commentCount: number;
  likedByMe: boolean;
  comments: InteractionRecord[];
  reviews: InteractionRecord[];
}

export interface CommentPage {
  items: InteractionRecord[];
  total: number;
  page: number;
  pageSize: number;
}

export interface LikeResult {
  liked: boolean;
  likeCount: number;
}

export interface InteractionItemView extends InteractionRecord {
  authorLabel: string;
  timeLabel: string;
  avatarSrc: string;
  avatarInitial: string;
  canDelete: boolean;
  hidden: boolean;
  imageFiles: InteractionFileView[];
  otherFiles: InteractionFileView[];
  audioItem: InteractionAudio | null;
  hasMedia: boolean;
}

export interface CommentThreadView extends InteractionItemView {
  replies: InteractionItemView[];
  replyCount: number;
  repliesExpanded: boolean;
  visibleReplies: InteractionItemView[];
  moreRepliesLabel: string;
}

export const INTERACTION_AVATAR_PLACEHOLDER = AVATAR_FALLBACK;

const CONTENT_MAX = 500;

export const interactionUiCopy = {
  closed: interactionCopy.closed,
  report: '举报',
  reportSuccess: '已提交，我们会尽快处理',
  /** 与 BE HIDE 占位一致 */
  hidden: '已屏蔽',
  reply: '回复',
  cancelReply: '取消回复',
  replyPlaceholder: (name: string) => `回复 ${name}（1–500 字）`,
  loadMore: '加载更多评论',
  reportPending: '举报功能即将开放',
} as const;

/**
 * 校验评论/点评正文。
 * - 默认：必须 1–500 字
 * - 传入 hasFiles=true：允许纯附件（无正文），正文仍最多 500 字
 */
export function validateInteractionContent(
  raw: string,
  options?: { hasFiles?: boolean },
): string {
  const content = (raw || '').trim();
  const length = Array.from(content).length;
  if (length > CONTENT_MAX) return `内容最多 ${CONTENT_MAX} 字`;
  if (!content) {
    if (options?.hasFiles) return '';
    return options ? '请填写内容或添加附件' : '请填写内容';
  }
  return '';
}

/** @deprecated 使用 validateInteractionContent(raw, { hasFiles }) */
export function validateInteractionCompose(input: {
  content?: string | null;
  hasFiles?: boolean;
}): string {
  return validateInteractionContent(String(input.content || ''), {
    hasFiles: Boolean(input.hasFiles),
  });
}

function formatBytes(size: number): string {
  if (!Number.isFinite(size) || size < 0) return '';
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function isImageFile(file: Pick<InteractionFile, 'category' | 'mimeType'>): boolean {
  return file.category === 'IMAGE' || /^image\//i.test(file.mimeType || '');
}

function isVideoFile(file: Pick<InteractionFile, 'category' | 'mimeType'>): boolean {
  return file.category === 'VIDEO' || /^video\//i.test(file.mimeType || '');
}

function isAudioFile(file: Pick<InteractionFile, 'category' | 'mimeType'>): boolean {
  return file.category === 'AUDIO' || /^audio\//i.test(file.mimeType || '');
}

function categoryLabel(file: InteractionFile): string {
  if (isImageFile(file)) return '图片';
  if (isVideoFile(file)) return '视频';
  if (isAudioFile(file)) return '音频';
  if (file.category === 'FILE') return '文件';
  return (file.category || '文件').slice(0, 4);
}

function fileDetailHint(file: InteractionFile): string {
  if (isVideoFile(file) && file.videoDurationMs) return formatDurationMs(file.videoDurationMs);
  if (isAudioFile(file) && file.audioDurationMs) return formatDurationMs(file.audioDurationMs);
  return '';
}

export function toInteractionFileView(file: InteractionFile): InteractionFileView {
  return {
    ...file,
    sizeLabel: formatBytes(file.sizeBytes || 0),
    previewUrl: '',
    categoryLabel: categoryLabel(file),
    detailHint: fileDetailHint(file),
    isImage: isImageFile(file),
    isVideo: isVideoFile(file),
    isAudio: isAudioFile(file),
  };
}

/** 归一化评论附件：files 优先；audio 字段或 AUDIO 类文件抽出播放摘要 */
export function splitInteractionMedia(record: Pick<InteractionRecord, 'files' | 'audio'>): {
  imageFiles: InteractionFileView[];
  otherFiles: InteractionFileView[];
  audioItem: InteractionAudio | null;
  hasMedia: boolean;
} {
  const rawFiles = Array.isArray(record.files) ? record.files.filter(Boolean) : [];
  const views = rawFiles.map(toInteractionFileView);
  const imageFiles = views.filter((file) => file.isImage);
  const otherFiles = views.filter((file) => !file.isImage && !file.isAudio);
  const audioFile = views.find((file) => file.isAudio);
  const audioFromField =
    record.audio && record.audio.fileId
      ? {
          fileId: record.audio.fileId,
          durationMs: Number(record.audio.durationMs) || 0,
          canPlay: record.audio.canPlay !== false,
        }
      : null;
  const audioItem =
    audioFromField ||
    (audioFile
      ? {
          fileId: audioFile.id,
          durationMs: Number(audioFile.audioDurationMs) || 0,
          canPlay: true,
        }
      : null);
  return {
    imageFiles,
    otherFiles,
    audioItem,
    hasMedia: imageFiles.length > 0 || otherFiles.length > 0 || Boolean(audioItem),
  };
}

export function canModerateInteractions(input: {
  isGroupActivity: boolean;
  groupRole?: string | null;
}): boolean {
  if (!input.isGroupActivity) return false;
  const role = (input.groupRole || '').toUpperCase();
  return role === 'OWNER' || role === 'ADMIN';
}

export function canInteractWithCheckin(status?: string | null): boolean {
  return (status || '').toUpperCase() === 'VALID';
}

/** 关闭互动后：不可新赞/新评；仍可看历史、取消赞、删除、点评 */
export function canComposeInteraction(interactionEnabled?: boolean | null): boolean {
  return interactionEnabled !== false;
}

export function formatInteractionTime(value?: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 评论区展示用相对时间，贴近视频号评论骨架 */
export function formatRelativeInteractionTime(value?: string | null, now = Date.now()): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const diff = now - date.getTime();
  if (diff < 45_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.max(1, Math.floor(diff / 60_000))}分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}小时前`;
  if (diff < 86_400_000 * 7) return `${Math.floor(diff / 86_400_000)}天前`;
  return formatInteractionTime(value);
}

export function toInteractionItemViews(
  items: InteractionRecord[] | null | undefined,
  input: {
    currentUserId?: string | null;
    canModerate: boolean;
  },
): InteractionItemView[] {
  return (items || []).map((item) => {
    const isMine = Boolean(input.currentUserId && item.authorId === input.currentUserId);
    const hidden = String(item.content || '').trim() === interactionUiCopy.hidden;
    const nickname = String(
      item.authorNickname || item.nickname || (item as { author_nickname?: string }).author_nickname || '',
    ).trim();
    const authorLabel = isMine ? '我' : nickname || '圈成员';
    const avatarUrl = pickAvatarRaw(item as unknown as Record<string, unknown>) || item.avatarUrl || null;
    const media = hidden
      ? { imageFiles: [], otherFiles: [], audioItem: null, hasMedia: false }
      : splitInteractionMedia(item);
    return {
      ...item,
      avatarUrl,
      parentId: item.parentId ?? null,
      rootId: item.rootId ?? null,
      authorLabel,
      timeLabel: formatRelativeInteractionTime(item.createdAt),
      avatarSrc: '',
      avatarInitial: avatarNameInitial(nickname || authorLabel, isMine ? '我' : '圈'),
      canDelete: isMine || input.canModerate,
      hidden,
      imageFiles: media.imageFiles,
      otherFiles: media.otherFiles,
      audioItem: media.audioItem,
      hasMedia: media.hasMedia,
    };
  });
}

function interactionAvatarRaw(item: InteractionRecord): string {
  return pickAvatarRaw(item as unknown as Record<string, unknown>) || String(item.avatarUrl || '').trim();
}

/** 将评论/点评头像解析为 <image> 可用地址；失败留空，由 UI 显示昵称首字。 */
export async function resolveInteractionAvatars<T extends InteractionItemView>(
  items: T[],
  input: {
    myAvatarSrc?: string;
    myAvatarInitial?: string;
    currentUserId?: string | null;
    avatarByUserId?: Record<string, string>;
  } = {},
): Promise<T[]> {
  return Promise.all(
    items.map(async (item) => {
      const isMine = Boolean(input.currentUserId && item.authorId === input.currentUserId);
      const initial =
        item.avatarInitial ||
        (isMine
          ? input.myAvatarInitial || avatarNameInitial(item.authorLabel, '我')
          : avatarNameInitial(item.authorLabel, '圈'));
      if (isMine && isRealAvatarSrc(input.myAvatarSrc)) {
        return { ...item, avatarSrc: String(input.myAvatarSrc), avatarInitial: initial };
      }
      if (isRealAvatarSrc(item.avatarSrc)) {
        return { ...item, avatarInitial: initial };
      }
      const fromMap = (input.avatarByUserId?.[item.authorId] || '').trim();
      const raw = interactionAvatarRaw(item) || fromMap;
      if (!raw) return { ...item, avatarSrc: '', avatarInitial: initial };
      const src = await resolveUserAvatarSrc(raw);
      return {
        ...item,
        avatarSrc: isRealAvatarSrc(src) ? src : '',
        avatarInitial: initial,
      };
    }),
  );
}

export async function resolveCommentThreadAvatars(
  threads: CommentThreadView[],
  input: { myAvatarSrc?: string; currentUserId?: string | null } = {},
): Promise<CommentThreadView[]> {
  return Promise.all(
    threads.map(async (thread) => {
      const [root] = await resolveInteractionAvatars([thread], input);
      const replies = await resolveInteractionAvatars(thread.replies, input);
      const visibleReplies = thread.repliesExpanded ? replies : replies.slice(0, 1);
      return {
        ...root,
        replies,
        visibleReplies,
      };
    }),
  );
}

/** 扁平评论 → 两级线程（更深回复仍挂同一 root，UI 只展示两级） */
export function buildCommentThreads(
  items: InteractionRecord[] | null | undefined,
  input: {
    currentUserId?: string | null;
    canModerate: boolean;
    expandedReplyMap?: Record<string, boolean>;
  },
): CommentThreadView[] {
  const views = toInteractionItemViews(items, input);
  const roots = views.filter((row) => !row.rootId && !row.parentId);
  const replies = views.filter((row) => Boolean(row.rootId || row.parentId));
  const byRoot = new Map<string, InteractionItemView[]>();
  replies.forEach((row) => {
    const key = String(row.rootId || row.parentId || '');
    if (!key) return;
    const list = byRoot.get(key) || [];
    list.push(row);
    byRoot.set(key, list);
  });
  const sortAsc = (a: InteractionItemView, b: InteractionItemView) =>
    String(a.createdAt).localeCompare(String(b.createdAt)) || a.id.localeCompare(b.id);
  const expandedReplyMap = input.expandedReplyMap || {};
  return roots
    .slice()
    .sort(
      (a, b) =>
        String(b.createdAt).localeCompare(String(a.createdAt)) || b.id.localeCompare(a.id),
    )
    .map((root) => {
      const allReplies = (byRoot.get(root.id) || []).slice().sort(sortAsc);
      const repliesExpanded = Boolean(expandedReplyMap[root.id]) || allReplies.length <= 1;
      return {
        ...root,
        replies: allReplies,
        replyCount: allReplies.length,
        repliesExpanded,
        visibleReplies: repliesExpanded ? allReplies : allReplies.slice(0, 1),
        moreRepliesLabel: allReplies.length > 1 ? `${allReplies.length}条回复` : '',
      };
    });
}

export function likeButtonLabel(likedByMe: boolean, likeCount: number): string {
  const count = Number.isFinite(likeCount) ? Math.max(0, likeCount) : 0;
  return likedByMe ? `已赞 ${count}` : `赞 ${count}`;
}

export function mapInteractionError(error: unknown): string {
  if (!(error instanceof AppError)) return '操作失败，请重试';
  if (error.code === 'RESOURCE_NOT_FOUND' || error.code === 404) {
    return '暂无权限或记录不可互动';
  }
  if (error.code === 'FORBIDDEN' || error.code === 403) {
    return error.message || interactionUiCopy.closed;
  }
  if (error.code === 'CONFLICT' || error.code === 409) {
    return error.message || '请勿重复提交';
  }
  if (error.code === 'VALIDATION_FAILED' || error.code === 400) {
    return error.message || '内容不符合要求';
  }
  if (error.code === 'NETWORK_ERROR' || error.code === 'TIMEOUT') {
    return error.message || '网络连接异常，请检查网络';
  }
  return error.message || '操作失败，请重试';
}

export const checkinInteractionService = {
  detail(submissionId: string) {
    return request<InteractionDetail>({
      path: `/checkins/${encodeURIComponent(submissionId)}/interactions`,
      showErrorToast: false,
    });
  },
  listComments(submissionId: string, page = 1, pageSize = 20) {
    return request<CommentPage>({
      path: `/checkins/${encodeURIComponent(submissionId)}/comments`,
      method: 'GET',
      data: { page, pageSize },
      showErrorToast: false,
    });
  },
  listReviews(submissionId: string, page = 1, pageSize = 20) {
    return request<CommentPage>({
      path: `/checkins/${encodeURIComponent(submissionId)}/reviews`,
      method: 'GET',
      data: { page, pageSize },
      showErrorToast: false,
    });
  },
  like(submissionId: string) {
    return request<LikeResult>({
      path: `/checkins/${encodeURIComponent(submissionId)}/like`,
      method: 'PUT',
      data: {},
      showErrorToast: false,
    });
  },
  unlike(submissionId: string) {
    return request<LikeResult>({
      path: `/checkins/${encodeURIComponent(submissionId)}/like`,
      method: 'DELETE',
      data: {},
      showErrorToast: false,
    });
  },
  createComment(
    submissionId: string,
    content: string,
    idempotencyKey: string,
    parentId?: string,
    extras?: Pick<InteractionComposePayload, 'fileIds' | 'batchId'>,
  ) {
    const data: InteractionComposePayload = { content };
    if (parentId) data.parentId = parentId;
    if (extras?.fileIds?.length) data.fileIds = extras.fileIds;
    if (extras?.batchId && extras.fileIds?.length) data.batchId = extras.batchId;
    return request<InteractionRecord, InteractionComposePayload>({
      path: `/checkins/${encodeURIComponent(submissionId)}/comments`,
      method: 'POST',
      data,
      header: { 'Idempotency-Key': idempotencyKey },
      showErrorToast: false,
    });
  },
  /** 后端约定：回复仅正文，暂不支持附件 */
  createReply(submissionId: string, parentId: string, content: string, idempotencyKey: string) {
    return request<InteractionRecord, { content: string }>({
      path: `/checkins/${encodeURIComponent(submissionId)}/comments/${encodeURIComponent(parentId)}/replies`,
      method: 'POST',
      data: { content },
      header: { 'Idempotency-Key': idempotencyKey },
      showErrorToast: false,
    });
  },
  deleteComment(submissionId: string, itemId: string, reason?: string) {
    return request<unknown, { reason?: string }>({
      path: `/checkins/${encodeURIComponent(submissionId)}/comments/${encodeURIComponent(itemId)}`,
      method: 'DELETE',
      data: reason ? { reason } : {},
      showErrorToast: false,
    });
  },
  createReview(
    submissionId: string,
    content: string,
    idempotencyKey: string,
    extras?: Pick<InteractionComposePayload, 'fileIds' | 'batchId'>,
  ) {
    const data: Omit<InteractionComposePayload, 'parentId'> = { content };
    if (extras?.fileIds?.length) data.fileIds = extras.fileIds;
    if (extras?.batchId && extras.fileIds?.length) data.batchId = extras.batchId;
    return request<InteractionRecord, typeof data>({
      path: `/checkins/${encodeURIComponent(submissionId)}/reviews`,
      method: 'POST',
      data,
      header: { 'Idempotency-Key': idempotencyKey },
      showErrorToast: false,
    });
  },
  deleteReview(submissionId: string, itemId: string, reason?: string) {
    return request<unknown, { reason?: string }>({
      path: `/checkins/${encodeURIComponent(submissionId)}/reviews/${encodeURIComponent(itemId)}`,
      method: 'DELETE',
      data: reason ? { reason } : {},
      showErrorToast: false,
    });
  },
};
