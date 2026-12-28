import { navigateTour, returnToTourStep } from '../../utils/onboarding';
import { showModal, showToast } from '../../utils/ui-overlay';
import { AppError } from '../../services/http';
import { beginPageRequest, pausePageRequests, resumePageRequests, disposePageRequests } from '../../utils/page-requests';
import { canViewGroupBookshelf } from '../../services/books';
import {
  canManageGroup,
  canViewMembers,
  groupService,
  mapGroupError,
  resolveGroupAccessError,
  type GroupAccessErrorKind,
  Group,
} from '../../services/groups';
import { canViewGroupLeaderboard } from '../../services/leaderboard';
import { ROUTES } from '../../constants/routes';
import { harvestSubscribeQuota } from '../../services/reminders';
import {
  COVER_PLACEHOLDER,
  isCoverPlaceholder,
  pickAvatarRaw,
  resolvePreviewUrl,
} from '../../services/profile-media';
import {
  backfillFeedAvatarUrls,
  checkinFeedService,
  feedEmptyCopy,
  hydrateFeedLikeStates,
  interactionCountLabel,
  mapFeedError,
  mergeFeedPages,
  resolveFeedAvatars,
  type FeedItemView,
  type FeedTab,
} from '../../services/checkin-feed';
import {
  checkinInteractionService,
  likeButtonLabel,
  mapInteractionError,
} from '../../services/checkin-interactions';
import { authStore } from '../../stores/auth';
import { userProfileService } from '../../services/user-profile';

const FEED_PAGE_SIZE = 5;
/** 列表可视区按约 5 行高度固定，内部滚动查看 */
const FEED_ROW_HEIGHT_RPX = 148;
const FEED_SCROLL_HEIGHT_RPX = FEED_PAGE_SIZE * FEED_ROW_HEIGHT_RPX;

type FeedCacheBucket = {
  items: FeedItemView[];
  page: number;
  total: number;
  hasMore: boolean;
  businessDate: string;
};

function formatFeedDate(value: string): string {
  return value.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$1年$2月$3日');
}

function emptyFeedCache(): Record<FeedTab, FeedCacheBucket> {
  return {
    today: { items: [], page: 0, total: 0, hasMore: false, businessDate: '' },
    feed: { items: [], page: 0, total: 0, hasMore: false, businessDate: '' },
  };
}

Page({
  feedCache: emptyFeedCache(),
  data: {
    id: '', loading: true, error: '', errorKind: '' as GroupAccessErrorKind | '', errorTitle: '', errorCanRetry: true, notice: '', busy: false, group: {} as Group, roleText: '', canManage: false, canViewMembers: false, canViewLeaderboard: false, canApply: false, isAuthenticated: false, applyText: '申请加入',
    coverUrl: COVER_PLACEHOLDER,
    coverIsPlaceholder: true,
    nameInitial: '圈',
    tagList: [] as string[],
    visibilityLabel: '',
    roleShort: '',
    ownerLabel: '',
    feedTab: 'today' as FeedTab,
    feedItems: [] as FeedItemView[],
    feedPage: 0,
    feedTotal: 0,
    feedHasMore: false,
    feedLoading: false,
    feedError: '',
    feedEmptyText: feedEmptyCopy('today'),
    feedBusinessDate: '',
    feedScrollHeight: FEED_SCROLL_HEIGHT_RPX,
    isOwner: false,
  },
  onLoad(options: { id?: string }) { this.setData({ id: options.id || '' }); },
  onShow() {
    returnToTourStep(2);
    resumePageRequests(this);
    if (!this.data.id) return;
    void this.load();
  },
  onHide() { pausePageRequests(this); },
  onUnload() { disposePageRequests(this); },
  onTourTarget() {
    if (!this.data.canViewLeaderboard) return;
    navigateTour(`${ROUTES.completionLeaderboard}?groupId=${encodeURIComponent(this.data.id)}&tour=1`, 2, () => this.selectComponent('#visitorTour')?.release());
  },

  onFeedScrollToLower() {
    if ((!this.data.group.myRole && !this.data.canViewLeaderboard) || this.data.group.status === 'DISSOLVED') return;
    if (this.data.feedHasMore && !this.data.feedLoading) {
      void this.loadFeed(false);
    }
  },
  openEditProfile() {
    if (!this.data.canManage) return;
    wx.navigateTo({ url: `${ROUTES.groupEdit}?id=${encodeURIComponent(this.data.id)}` });
  },
  openPlans() {
    wx.navigateTo({ url: `${ROUTES.planList}?groupId=${encodeURIComponent(this.data.id)}` });
  },
  openGroupMembers() {
    if (!this.data.canViewMembers) return;
    wx.navigateTo({ url: `${ROUTES.groupMembers}?groupId=${encodeURIComponent(this.data.id)}` });
  },
  onOwnExitAction() {
    if (this.data.busy || !this.data.group.myRole || this.data.group.status === 'DISSOLVED') return;
    const isOwner = this.data.isOwner;
    showModal({
      title: isOwner ? '解散圈子' : '退出圈子',
      content: isOwner
        ? '解散后无法继续管理圈子和申请；历史记录不会删除。此操作不可逆。'
        : '退出后需要按当前加入规则重新申请。圈主须先转让圈子。',
      confirmText: '确认',
      cancelText: '取消',
      success: ({ confirm }) => {
        if (confirm) void this.runOwnExitAction();
      },
    });
  },
  async runOwnExitAction() {
    if (this.data.busy || !this.data.id) return;
    const isOwner = this.data.isOwner;
    this.setData({ busy: true, notice: '' });
    try {
      if (isOwner) {
        await groupService.dissolve(this.data.id);
        showToast({ title: '圈子已解散', icon: 'none' });
        wx.reLaunch({ url: ROUTES.myCircles });
        return;
      }
      await groupService.leave(this.data.id);
      showToast({ title: '已退出圈子', icon: 'none' });
      wx.navigateBack({ fail: () => wx.switchTab({ url: ROUTES.circles }) });
    } catch (error) {
      this.setData({ notice: mapGroupError(error) });
      if (
        error instanceof AppError &&
        (error.code === 'FORBIDDEN' || error.code === 'CONFLICT' || error.code === 'RESOURCE_NOT_FOUND')
      ) {
        void this.load();
      }
    } finally {
      this.setData({ busy: false });
    }
  },
  goBack() {
    wx.navigateBack({ fail: () => wx.switchTab({ url: ROUTES.circles }) });
  },
  openSummary() {
    if (!this.data.canManage) return;
    wx.navigateTo({ url: `${ROUTES.summary}?groupId=${encodeURIComponent(this.data.id)}` });
  },
  openBookshelf() {
    if (!canViewGroupBookshelf(this.data.group)) return;
    wx.navigateTo({ url: `${ROUTES.groupBookshelf}?groupId=${encodeURIComponent(this.data.id)}` });
  },
  openLeaderboard() {
    if (!this.data.canViewLeaderboard) return;
    wx.navigateTo({
      url: `${ROUTES.completionLeaderboard}?groupId=${encodeURIComponent(this.data.id)}`,
    });
  },
  openCompletionLeaderboard() {
    if (!this.data.canViewLeaderboard) return;
    wx.navigateTo({
      url: `${ROUTES.completionLeaderboard}?groupId=${encodeURIComponent(this.data.id)}`,
    });
  },
  openCompletionStats() {
    if (!this.data.canManage || this.data.group.status === 'DISSOLVED') return;
    wx.navigateTo({
      url: `${ROUTES.completionStats}?groupId=${encodeURIComponent(this.data.id)}`,
    });
  },
  async load() {
    const run = beginPageRequest(this, 'detail', () => this.data.id);
    if (!this.data.id) {
      this.setData({
        loading: false,
        error: '缺少圈子 ID',
        errorKind: 'load',
        errorTitle: '圈子暂时无法加载',
        errorCanRetry: false,
      });
      return;
    }
    this.setData({ loading: true, error: '', errorKind: '', errorTitle: '', errorCanRetry: true, notice: '' });
    try {
      const group = await (authStore.getState().isAuthenticated
        ? groupService.get(this.data.id)
        : groupService.discoverDetail(this.data.id));
      if (!run.current()) return;
      if (group.myRole) wx.setStorageSync('easyhe_recent_group_id', group.id);
      const canManage = canManageGroup(group);
      const isOwner = group.myRole === 'OWNER';
      const pending = group.applicationStatus === 'PENDING';
      const coverUrl = group.coverUrl || COVER_PLACEHOLDER;
      this.setData({
        group,
        isAuthenticated: authStore.getState().isAuthenticated,
        canManage,
        isOwner,
        canViewMembers: canViewMembers(group),
        canViewLeaderboard: canViewGroupLeaderboard(group) || (group.visibility === 'DISCOVERABLE' && group.status !== 'DISSOLVED'),
        canApply:
          group.visibility === 'DISCOVERABLE' &&
          !group.myRole &&
          !pending &&
          group.status !== 'DISSOLVED',
        applyText: group.joinPolicy === 'DIRECT' ? '加入圈子' : '申请加入',
        roleText: group.myRole
          ? `我的角色：${group.myRole === 'OWNER' ? '圈主' : group.myRole === 'ADMIN' ? '管理员' : '成员'}`
          : pending
            ? '申请审核中'
            : '公开摘要',
        roleShort: group.myRole
          ? group.myRole === 'OWNER'
            ? '圈主'
            : group.myRole === 'ADMIN'
              ? '管理员'
              : '成员'
          : pending
            ? '审核中'
            : '访客',
        coverUrl,
        coverIsPlaceholder: isCoverPlaceholder(coverUrl),
        nameInitial: (group.name || '').trim().slice(0, 1) || '圈',
        tagList: (group.tags || []).slice(0, 6),
        visibilityLabel: group.visibility === 'PRIVATE' ? '私有圈' : '可发现圈',
        ownerLabel: group.ownerNickname || '',
      });
      if (!group.coverUrl && authStore.getState().isAuthenticated && group.coverFileId) {
        const session = authStore.getSessionVersion();
        void resolvePreviewUrl(group.coverFileId).then(url => {
          if (run.current() && authStore.isCurrentSession(session) && this.data.group.id === group.id) {
            this.setData({ coverUrl: url, coverIsPlaceholder: isCoverPlaceholder(url) });
          }
        }).catch(() => { /* The circle remains readable when its cover cannot load. */ });
      }
      this.feedCache = emptyFeedCache();
      if (group.myRole && group.status !== 'DISSOLVED') {
        void this.loadFeed(true);
      } else {
        this.setData({
          feedItems: [],
          feedPage: 0,
          feedTotal: 0,
          feedHasMore: false,
          feedError: '',
          feedBusinessDate: '',
        });
        if (group.visibility === 'DISCOVERABLE' && group.status !== 'DISSOLVED') void this.loadFeed(true);
      }
    } catch (error) {
      if (!run.current()) return;
      const access = resolveGroupAccessError(error);
      this.setData({
        error: access.message,
        errorKind: access.kind,
        errorTitle: access.title,
        errorCanRetry: access.canRetry,
      });
    }
    finally { if (run.current()) this.setData({ loading: false }); }
  },

  onFeedTab(event: WechatMiniprogram.TouchEvent) {
    const tab = event.currentTarget.dataset.tab as FeedTab;
    if (!tab) return;
    if (tab === this.data.feedTab) {
      void this.loadFeed(true);
      return;
    }
    const cached = this.feedCache[tab];
    if (cached.items.length) {
      this.setData({
        feedTab: tab,
        feedEmptyText: feedEmptyCopy(tab),
        feedItems: cached.items.slice(),
        feedPage: cached.page,
        feedTotal: cached.total,
        feedHasMore: cached.hasMore,
        feedBusinessDate: formatFeedDate(cached.businessDate),
        feedError: '',
      });
      return;
    }
    this.setData({
      feedTab: tab,
      feedEmptyText: feedEmptyCopy(tab),
      feedItems: [],
      feedPage: 0,
      feedTotal: 0,
      feedHasMore: false,
      feedError: '',
      feedBusinessDate: '',
    });
    void this.loadFeed(true);
  },

  reloadFeed() {
    this.feedCache[this.data.feedTab] = {
      items: [],
      page: 0,
      total: 0,
      hasMore: false,
      businessDate: '',
    };
    void this.loadFeed(true);
  },

  openFeedDetail(event: WechatMiniprogram.TouchEvent) {
    if (!authStore.getState().isAuthenticated) return;
    const id = event.currentTarget.dataset.id as string;
    if (!id) return;
    wx.navigateTo({ url: `${ROUTES.checkinDetail}?id=${encodeURIComponent(id)}` });
  },

  onFeedAction(event: WechatMiniprogram.TouchEvent) {
    if (!authStore.getState().isAuthenticated) return;
    const id = String(event.currentTarget.dataset.id || '');
    const action = String(event.currentTarget.dataset.action || '');
    if (!id || !action) return;
    if (action === 'like') {
      void this.toggleFeedLike(id);
      return;
    }
    if (action === 'comment' || action === 'review') {
      wx.navigateTo({
        url: `${ROUTES.checkinDetail}?id=${encodeURIComponent(id)}&interact=${encodeURIComponent(action)}`,
      });
    }
  },

  patchFeedItem(id: string, patch: Partial<FeedItemView>) {
    const tab = this.data.feedTab;
    const cached = this.feedCache[tab];
    if (cached.items.length) {
      this.feedCache[tab] = {
        ...cached,
        items: cached.items.map((item) => (item.id === id ? { ...item, ...patch } : item)),
      };
    }
    const feedItems = this.data.feedItems.map((item) =>
      item.id === id ? { ...item, ...patch } : item,
    );
    this.setData({ feedItems });
  },

  async toggleFeedLike(id: string) {
    const item = this.data.feedItems.find((row) => row.id === id);
    if (!item || item.likeBusy) return;

    this.patchFeedItem(id, { likeBusy: true });
    const prev = {
      likedByMe: item.likedByMe,
      likeCount: item.likeCount,
      likeLabel: item.likeLabel,
      interactionLabel: item.interactionLabel,
      commentCount: item.commentCount,
      reviewCount: item.reviewCount,
    };
    try {
      // feed 列表不含 likedByMe：先读互动态再切换，避免误点赞
      const snapshot = await checkinInteractionService.detail(id);
      const commentCount = snapshot.commentCount || item.commentCount;
      const reviewCount = (snapshot.reviews || []).length || item.reviewCount || 0;
      const nextLiked = !snapshot.likedByMe;
      const optimisticCount = Math.max(0, (snapshot.likeCount || 0) + (nextLiked ? 1 : -1));
      this.patchFeedItem(id, {
        likedByMe: nextLiked,
        likeStateKnown: true,
        likeCount: optimisticCount,
        commentCount,
        reviewCount,
        likeLabel: likeButtonLabel(nextLiked, optimisticCount),
        interactionLabel: interactionCountLabel(optimisticCount, commentCount),
      });
      const result = nextLiked
        ? await checkinInteractionService.like(id)
        : await checkinInteractionService.unlike(id);
      const likeCount = result.likeCount;
      const liked = Boolean(result.liked);
      this.patchFeedItem(id, {
        likeBusy: false,
        likedByMe: liked,
        likeStateKnown: true,
        likeCount,
        likeLabel: likeButtonLabel(liked, likeCount),
        interactionLabel: interactionCountLabel(likeCount, commentCount),
      });
    } catch (error) {
      this.patchFeedItem(id, {
        likeBusy: false,
        likedByMe: prev.likedByMe,
        likeCount: prev.likeCount,
        likeLabel: prev.likeLabel,
        interactionLabel: prev.interactionLabel,
        commentCount: prev.commentCount,
        reviewCount: prev.reviewCount,
      });
      showToast({
        title: mapInteractionError(error),
        icon: 'none',
      });
    }
  },

  async buildAvatarByUserId(): Promise<Record<string, string>> {
    const map: Record<string, string> = {
      ...(((this as { avatarByUserId?: Record<string, string> }).avatarByUserId) || {}),
    };
    const myId = authStore.getState().user?.id || '';
    let myAvatar = (authStore.getState().user?.avatarUrl || '').trim();
    try {
      const profile = await userProfileService.get();
      myAvatar = (profile.avatarUrl || '').trim() || myAvatar;
    } catch {
      // ignore
    }
    if (myId && myAvatar) map[myId] = myAvatar;

    try {
      const members = canViewMembers(this.data.group)
        ? await groupService.members(this.data.id, 1, { pageSize: 100 })
        : { items: [] };
      (members.items || []).forEach((member) => {
        const avatar = pickAvatarRaw(member as unknown as Record<string, unknown>) || (member.avatarUrl || '').trim();
        if (member.userId && avatar) map[member.userId] = avatar;
      });
    } catch {
      // 无成员列表权限时，至少保留本人头像
    }
    (this as { avatarByUserId?: Record<string, string> }).avatarByUserId = map;
    return map;
  },

  async loadFeed(reset: boolean) {
    if (!this.data.id) return;
    if (this.data.feedLoading && !reset) return;
    if (!reset && !this.data.feedHasMore) return;
    const run = beginPageRequest(this, 'feed', () => [this.data.id, this.data.feedTab]);

    const tab = this.data.feedTab;
    const cached = this.feedCache[tab];
    const page = reset ? 1 : (cached.page || this.data.feedPage) + 1;
    const needed = page * FEED_PAGE_SIZE;

    if (!reset && cached.items.length >= needed) {
      const items = cached.items.slice(0, needed);
      const hasMore = needed < cached.total;
      this.feedCache[tab] = { ...cached, page, hasMore };
      this.setData({
        feedItems: items,
        feedPage: page,
        feedTotal: cached.total,
        feedHasMore: hasMore,
        feedBusinessDate: formatFeedDate(cached.businessDate),
      });
      return;
    }

    const seq = ((this as { feedSeq?: number }).feedSeq || 0) + 1;
    (this as { feedSeq?: number }).feedSeq = seq;
    this.setData({ feedLoading: true, feedError: reset ? '' : this.data.feedError });
    try {
      const guest = !authStore.getState().isAuthenticated || !this.data.group.myRole;
      const [result, avatarByUserId] = await Promise.all([
        guest
          ? checkinFeedService.publicListByGroup(this.data.id, tab, page, FEED_PAGE_SIZE)
          : checkinFeedService.listByGroup(this.data.id, tab, page, FEED_PAGE_SIZE),
        guest ? Promise.resolve({}) : this.buildAvatarByUserId(),
      ]);
      if (!run.current() || (this as { feedSeq?: number }).feedSeq !== seq || this.data.feedTab !== tab) return;
      const previous = reset ? [] : cached.items;
      const merged = mergeFeedPages(previous, result.items || [], page);
      const withAvatars = backfillFeedAvatarUrls(merged, avatarByUserId);
      const withResolvedAvatars = await resolveFeedAvatars(withAvatars);
      const feedItems = guest ? withResolvedAvatars : await hydrateFeedLikeStates(withResolvedAvatars);
      if (!run.current() || (this as { feedSeq?: number }).feedSeq !== seq || this.data.feedTab !== tab) return;
      const total = result.total || 0;
      const hasMore = feedItems.length < total;
      const businessDate = result.businessDate || '';
      this.feedCache[tab] = {
        items: feedItems.slice(),
        page: result.page || page,
        total,
        hasMore,
        businessDate,
      };
      this.setData({
        feedItems,
        feedPage: result.page || page,
        feedTotal: total,
        feedHasMore: hasMore,
        feedBusinessDate: formatFeedDate(businessDate),
        feedEmptyText: feedEmptyCopy(tab),
        feedError: '',
      });
    } catch (error) {
      if (!run.current() || (this as { feedSeq?: number }).feedSeq !== seq || this.data.feedTab !== tab) return;
      if (reset) {
        this.feedCache[tab] = { items: [], page: 0, total: 0, hasMore: false, businessDate: '' };
        this.setData({
          feedItems: [],
          feedPage: 0,
          feedTotal: 0,
          feedHasMore: false,
          feedError: mapFeedError(error, 'group'),
        });
      } else {
        this.setData({ feedError: mapFeedError(error, 'group') });
      }
    } finally {
      if (run.current() && (this as { feedSeq?: number }).feedSeq === seq) {
        this.setData({ feedLoading: false });
      }
    }
  },

  async apply() {
    if (this.data.busy) return;
    if (!authStore.getState().isAuthenticated) {
      wx.navigateTo({ url: ROUTES.login });
      return;
    }
    this.setData({ busy: true, notice: '' });
    try { await harvestSubscribeQuota(); const result = await groupService.apply(this.data.id); this.setData({ notice: result.status === 'PENDING' ? '申请已提交，等待审核' : '已加入圈子', canApply: false }); if (result.status !== 'PENDING') void this.load(); }
    catch (error) { this.setData({ notice: mapGroupError(error) }); }
    finally { this.setData({ busy: false }); }
  },
});
