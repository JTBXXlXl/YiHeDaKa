import { request, AppError } from './http';
import type { HistoryAudio } from './checkin-history';
import { checkinInteractionService, likeButtonLabel } from './checkin-interactions';
import {
  avatarNameInitial,
  isRealAvatarSrc,
  pickAvatarRaw,
  resolveUserAvatarSrc,
} from './profile-media';

export type FeedTab = 'today' | 'feed';

export interface CheckinFeedItem {
  id: string;
  userId: string;
  nickname: string | null;
  avatarUrl: string | null;
  title: string;
  summaryText: string;
  mediaTypes: string[];
  targetDate: string;
  submittedAt: string;
  relativeTime: string;
  likeCount: number;
  commentCount: number;
  reviewCount?: number;
  likedByMe?: boolean;
  activityId?: string;
  activityTitle?: string;
}

export interface CheckinFeedPage {
  items: CheckinFeedItem[];
  total: number;
  page: number;
  pageSize: number;
  businessDate: string;
}

export interface FeedItemView extends CheckinFeedItem {
  displayName: string;
  avatarSrc: string;
  avatarInitial: string;
  activityLabel: string;
  mediaLabels: string[];
  mediaHint: string;
  hasAudio: boolean;
  hasVideo: boolean;
  hasImage: boolean;
  interactionLabel: string;
  likedByMe: boolean;
  /** 是否已从列表字段或互动摘要确认过本人点赞态 */
  likeStateKnown: boolean;
  likeBusy: boolean;
  likeLabel: string;
  audio: HistoryAudio | null;
  videoUrl: string;
  playError: string;
  loadingMedia: boolean;
}

const MEDIA_LABELS: Record<string, string> = {
  IMAGE: '图片',
  AUDIO: '录音',
  VIDEO: '视频',
  FILE: '文件',
};

export function feedEmptyCopy(tab: FeedTab): string {
  return tab === 'today' ? '今天还没有打卡' : '还没有动态';
}

export function viewOthersClosedHint(input: {
  isGroupActivity: boolean;
  allowViewOthers: boolean;
}): string {
  if (!input.isGroupActivity) return '';
  if (input.allowViewOthers) return '';
  return '圈主已关闭成员互看';
}

export function mediaTypeLabels(types: string[] | null | undefined): string[] {
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const raw of types || []) {
    const key = String(raw || '').toUpperCase();
    const label = MEDIA_LABELS[key];
    if (!label || seen.has(label)) continue;
    seen.add(label);
    labels.push(label);
  }
  return labels;
}

export function interactionCountLabel(likeCount: number, commentCount: number): string {
  const likes = Number.isFinite(likeCount) ? Math.max(0, likeCount) : 0;
  const comments = Number.isFinite(commentCount) ? Math.max(0, commentCount) : 0;
  return `赞 ${likes} · 评 ${comments}`;
}

/** 兼容后端字段别名，并允许后续用成员表补齐空头像。 */
export function normalizeFeedItem(raw: CheckinFeedItem | Record<string, unknown>): CheckinFeedItem {
  const row = (raw || {}) as Record<string, unknown>;
  const nickname =
    String(row.nickname || row.nickName || row.userNickname || row.user_nickname || '').trim() || null;
  const avatarUrl = pickAvatarRaw(row) || null;
  return {
    id: String(row.id || ''),
    userId: String(row.userId || row.user_id || ''),
    nickname,
    avatarUrl,
    title: String(row.title || ''),
    summaryText: String(row.summaryText || row.summary_text || ''),
    mediaTypes: Array.isArray(row.mediaTypes)
      ? (row.mediaTypes as string[])
      : Array.isArray(row.media_types)
        ? (row.media_types as string[])
        : [],
    targetDate: String(row.targetDate || row.target_date || ''),
    submittedAt: String(row.submittedAt || row.submitted_at || ''),
    relativeTime: String(row.relativeTime || row.relative_time || ''),
    likeCount: Number(row.likeCount ?? row.like_count) || 0,
    commentCount: Number(row.commentCount ?? row.comment_count) || 0,
    reviewCount: Number(row.reviewCount ?? row.review_count) || 0,
    likedByMe:
      typeof row.likedByMe === 'boolean'
        ? row.likedByMe
        : typeof row.liked_by_me === 'boolean'
          ? row.liked_by_me
          : undefined,
    activityId: row.activityId || row.activity_id ? String(row.activityId || row.activity_id) : undefined,
    activityTitle:
      row.activityTitle || row.activity_title
        ? String(row.activityTitle || row.activity_title)
        : undefined,
  };
}

export function toFeedItemView(item: CheckinFeedItem): FeedItemView {
  const normalized = normalizeFeedItem(item);
  const mediaLabels = mediaTypeLabels(normalized.mediaTypes);
  const hasAudio = mediaLabels.includes('录音');
  const hasVideo = mediaLabels.includes('视频');
  const hasImage = mediaLabels.includes('图片');
  const activityLabel = (normalized.activityTitle || '').trim();
  const displayName = (normalized.nickname || '').trim() || '学员';
  // 远端 /files/local 直链不能直接给 <image>；先空，resolveFeedAvatars 再补本地路径
  return {
    ...normalized,
    title: (normalized.title || '').trim() || '打卡',
    summaryText: normalized.summaryText || '',
    relativeTime: normalized.relativeTime || '',
    displayName,
    avatarSrc: '',
    avatarInitial: avatarNameInitial(displayName, '学'),
    likeCount: Number.isFinite(normalized.likeCount) ? Math.max(0, normalized.likeCount) : 0,
    commentCount: Number.isFinite(normalized.commentCount) ? Math.max(0, normalized.commentCount) : 0,
    reviewCount: Number.isFinite(normalized.reviewCount as number)
      ? Math.max(0, Number(normalized.reviewCount))
      : 0,
    activityLabel,
    mediaLabels,
    mediaHint: mediaLabels.length
      ? mediaLabels.length === 1
        ? mediaLabels[0]
        : `${mediaLabels[0]}等`
      : '',
    hasAudio,
    hasVideo,
    hasImage,
    interactionLabel: interactionCountLabel(normalized.likeCount, normalized.commentCount),
    likedByMe: Boolean(normalized.likedByMe),
    likeStateKnown: typeof normalized.likedByMe === 'boolean',
    likeBusy: false,
    likeLabel: likeButtonLabel(
      Boolean(normalized.likedByMe),
      Number.isFinite(normalized.likeCount) ? Math.max(0, normalized.likeCount) : 0,
    ),
    audio: null,
    videoUrl: '',
    playError: '',
    loadingMedia: false,
  };
}

/**
 * feed 列表常不带 likedByMe：对尚未确认的条目拉取互动摘要，点亮已赞图标。
 */
export async function hydrateFeedLikeStates(items: FeedItemView[]): Promise<FeedItemView[]> {
  return Promise.all(
    items.map(async (item) => {
      if (item.likeStateKnown) {
        return {
          ...item,
          likeLabel: likeButtonLabel(item.likedByMe, item.likeCount),
        };
      }
      try {
        const detail = await checkinInteractionService.detail(item.id);
        const likedByMe = Boolean(detail.likedByMe);
        const likeCount = Number.isFinite(detail.likeCount) ? Math.max(0, detail.likeCount) : item.likeCount;
        const commentCount = Number.isFinite(detail.commentCount)
          ? Math.max(0, detail.commentCount)
          : item.commentCount;
        const reviewCount = Array.isArray(detail.reviews)
          ? detail.reviews.length
          : item.reviewCount || 0;
        return {
          ...item,
          likedByMe,
          likeStateKnown: true,
          likeCount,
          commentCount,
          reviewCount,
          likeLabel: likeButtonLabel(likedByMe, likeCount),
          interactionLabel: interactionCountLabel(likeCount, commentCount),
        };
      } catch {
        return { ...item, likeStateKnown: false };
      }
    }),
  );
}

/** 用成员表 / 本人资料补齐 feed 里空的 avatarUrl。 */
export function backfillFeedAvatarUrls(
  items: FeedItemView[],
  avatarByUserId: Record<string, string>,
): FeedItemView[] {
  return items.map((item) => {
    if ((item.avatarUrl || '').trim()) return item;
    const fromMap = (avatarByUserId[item.userId] || '').trim();
    if (!fromMap) return item;
    return { ...item, avatarUrl: fromMap };
  });
}

/** 将 feed 头像下载为本地临时路径；失败则留空，由 UI 显示昵称首字。 */
export async function resolveFeedAvatars(items: FeedItemView[]): Promise<FeedItemView[]> {
  return Promise.all(
    items.map(async (item) => {
      const initial = item.avatarInitial || avatarNameInitial(item.displayName, '学');
      const raw = (item.avatarUrl || '').trim();
      if (!raw) return { ...item, avatarSrc: '', avatarInitial: initial };
      if (isRealAvatarSrc(item.avatarSrc) && item.avatarSrc !== raw) {
        return { ...item, avatarInitial: initial };
      }
      const src = await resolveUserAvatarSrc(raw);
      return {
        ...item,
        avatarSrc: isRealAvatarSrc(src) ? src : '',
        avatarInitial: initial,
      };
    }),
  );
}

export function mergeFeedPages(
  previous: FeedItemView[],
  next: CheckinFeedItem[],
  page: number,
): FeedItemView[] {
  const mapped = next.map((row) => toFeedItemView(normalizeFeedItem(row)));
  if (page <= 1) return mapped;
  const seen = new Set(previous.map((row) => row.id));
  const appended = mapped.filter((row) => !seen.has(row.id));
  return previous.concat(appended);
}

export function mapFeedError(error: unknown, scope: 'activity' | 'group' = 'activity'): string {
  if (!(error instanceof AppError)) return '加载失败，请重试';
  if (error.code === 'RESOURCE_NOT_FOUND' || error.code === 'FORBIDDEN' || error.code === 404) {
    return scope === 'group'
      ? '暂无权限查看动态，或圈子不存在'
      : '暂无权限查看动态，或活动不存在';
  }
  if (error.code === 'NETWORK_ERROR') return error.message || '网络连接异常，请检查网络';
  return error.message || '加载失败，请重试';
}

export function mapPlayError(error: unknown): string {
  if (!(error instanceof AppError)) return '暂时无法播放';
  if (
    error.code === 'RESOURCE_NOT_FOUND' ||
    error.code === 'FORBIDDEN' ||
    error.code === 404 ||
    error.code === 403
  ) {
    return '暂时无法播放';
  }
  if (error.code === 'NETWORK_ERROR') return error.message || '网络连接异常，请检查网络';
  return '暂时无法播放';
}

function qs(params: Record<string, string | number | undefined>): string {
  const parts: string[] = [];
  Object.keys(params).forEach((key) => {
    const value = params[key];
    if (value === undefined || value === '') return;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  });
  return parts.length ? `?${parts.join('&')}` : '';
}

export const checkinFeedService = {
  today(activityId: string, page = 1, pageSize = 20) {
    return request<CheckinFeedPage>({
      path: `/activities/${encodeURIComponent(activityId)}/checkins/today${qs({ page, pageSize })}`,
      showErrorToast: false,
    });
  },
  feed(activityId: string, page = 1, pageSize = 20) {
    return request<CheckinFeedPage>({
      path: `/activities/${encodeURIComponent(activityId)}/checkins/feed${qs({ page, pageSize })}`,
      showErrorToast: false,
    });
  },
  list(activityId: string, tab: FeedTab, page = 1, pageSize = 20) {
    return tab === 'today'
      ? this.today(activityId, page, pageSize)
      : this.feed(activityId, page, pageSize);
  },
  groupToday(groupId: string, page = 1, pageSize = 5) {
    return request<CheckinFeedPage>({
      path: `/groups/${encodeURIComponent(groupId)}/checkins/today${qs({ page, pageSize })}`,
      showErrorToast: false,
    });
  },
  groupFeed(groupId: string, page = 1, pageSize = 5) {
    return request<CheckinFeedPage>({
      path: `/groups/${encodeURIComponent(groupId)}/checkins/feed${qs({ page, pageSize })}`,
      showErrorToast: false,
    });
  },
  listByGroup(groupId: string, tab: FeedTab, page = 1, pageSize = 5) {
    return tab === 'today'
      ? this.groupToday(groupId, page, pageSize)
      : this.groupFeed(groupId, page, pageSize);
  },
  publicListByGroup(groupId: string, tab: FeedTab, page = 1, pageSize = 5) {
    return request<CheckinFeedPage>({
      path: `/groups/discover/${encodeURIComponent(groupId)}/checkins/${tab}${qs({ page, pageSize })}`,
      anonymous: true,
      showErrorToast: false,
      skipAuthRefresh: true,
    });
  },
};
