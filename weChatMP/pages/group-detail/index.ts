import { AppError } from '../../services/http';
import { canViewGroupBookshelf } from '../../services/books';
import {
  canManageGroup,
  canViewMembers,
  groupService,
  Group,
} from '../../services/groups';
import { canViewGroupLeaderboard } from '../../services/leaderboard';
import { ROUTES } from '../../constants/routes';
import { activityService } from '../../services/activities';
import { harvestSubscribeQuota } from '../../services/reminders';
import {
  COVER_PLACEHOLDER,
  isCoverPlaceholder,
  pickAvatarRaw,
  resolvePreviewUrl,
} from '../../services/profile-media';
import {
  completionProgressLabel,
  completionService,
  completionStateLabel,
  completionToneClass,
  mapCompletionError,
  shouldShowGroupCompletion,
  validateGroupCompletionRule,
} from '../../services/completion';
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

interface RuleTaskOption {
  id: string;
  title: string;
  selected: boolean;
}

function errorText(error: unknown): string {
  if (error instanceof AppError) {
    if (error.code === 'RESOURCE_NOT_FOUND') return '圈子不存在或无权查看';
    if (error.code === 'FORBIDDEN') return '当前角色无权执行此操作';
    if (error.code === 'CONFLICT') return '状态已变化，请刷新后重试';
    return error.message;
  }
  return '加载失败，请检查网络后重试';
}

Page({
  data: {
    id: '', loading: true, error: '', notice: '', busy: false, group: {} as Group, roleText: '', canManage: false, canViewMembers: false, canViewLeaderboard: false, canApply: false, isAuthenticated: false, applyText: '申请加入',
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
    isOwner: false,
    showCompletion: false,
    completionLabel: '',
    completionProgress: '',
    completionTone: '',
    completionDate: '',
    showRuleEditor: false,
    ruleEnabled: false,
    ruleTasks: [] as RuleTaskOption[],
    ruleBusy: false,
    ruleNotice: '',
  },
  onLoad(options: { id?: string }) { this.setData({ id: options.id || '' }); void this.load(); },
  onShow() {
    if (!this.data.id || !this.data.group.id) return;
    void this.load();
  },
  onReachBottom() {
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
  openIndependentTasks() {
    wx.navigateTo({ url: `${ROUTES.groupTasks}?groupId=${encodeURIComponent(this.data.id)}` });
  },
  openGroupMembers() {
    if (!this.data.canViewMembers) return;
    wx.navigateTo({ url: `${ROUTES.groupMembers}?groupId=${encodeURIComponent(this.data.id)}` });
  },
  onOwnExitAction() {
    if (this.data.busy || !this.data.group.myRole || this.data.group.status === 'DISSOLVED') return;
    const isOwner = this.data.isOwner;
    wx.showModal({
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
        wx.showToast({ title: '圈子已解散', icon: 'none' });
        wx.reLaunch({ url: ROUTES.myCircles });
        return;
      }
      await groupService.leave(this.data.id);
      wx.showToast({ title: '已退出圈子', icon: 'none' });
      wx.navigateBack({ fail: () => wx.switchTab({ url: ROUTES.circles }) });
    } catch (error) {
      this.setData({ notice: errorText(error) });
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
    if (!this.data.id) { this.setData({ loading: false, error: '缺少圈子 ID' }); return; }
    this.setData({ loading: true, error: '', notice: '' });
    try {
      const group = await (authStore.getState().isAuthenticated
        ? groupService.get(this.data.id)
        : groupService.discoverDetail(this.data.id));
      if (group.myRole) wx.setStorageSync('easyhe_recent_group_id', group.id);
      const canManage = canManageGroup(group);
      const isOwner = group.myRole === 'OWNER';
      const pending = group.applicationStatus === 'PENDING';
      const coverUrl = authStore.getState().isAuthenticated
        ? await resolvePreviewUrl(group.coverFileId)
        : group.coverUrl || COVER_PLACEHOLDER;
      this.setData({
        group,
        isAuthenticated: authStore.getState().isAuthenticated,
        canManage,
        isOwner,
        canViewMembers: canViewMembers(group),
        canViewLeaderboard: canViewGroupLeaderboard(group) || (!authStore.getState().isAuthenticated && group.visibility === 'DISCOVERABLE'),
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
      if (group.myRole && group.status !== 'DISSOLVED') {
        void this.loadCompletion();
        void this.loadFeed(true);
      } else {
        this.setData({
          showCompletion: false,
          completionLabel: '',
          completionProgress: '',
          completionTone: '',
          completionDate: '',
          feedItems: [],
          feedPage: 0,
          feedTotal: 0,
          feedHasMore: false,
          feedError: '',
          feedBusinessDate: '',
        });
        if (group.visibility === 'DISCOVERABLE' && group.status !== 'DISSOLVED') void this.loadFeed(true);
      }
    } catch (error) { this.setData({ error: errorText(error) }); }
    finally { this.setData({ loading: false }); }
  },

  async loadCompletion() {
    if (!this.data.id) return;
    try {
      const status = await completionService.group(this.data.id);
      const show = shouldShowGroupCompletion(status.state);
      this.setData({
        showCompletion: show,
        completionLabel: completionStateLabel(status.state, 'GROUP'),
        completionProgress: completionProgressLabel(status),
        completionTone: completionToneClass(status.state),
        completionDate: status.businessDate || '',
      });
    } catch (error) {
      this.setData({
        showCompletion: false,
        completionLabel: '',
        completionProgress: mapCompletionError(error),
        completionTone: 'completion--muted',
        completionDate: '',
      });
    }
  },

  async openRuleEditor() {
    if (!this.data.isOwner || this.data.group.status === 'DISSOLVED') return;
    this.setData({ showRuleEditor: true, ruleNotice: '', ruleBusy: true });
    try {
      const page = await activityService.list(1, 'PUBLISHED', 50, undefined, this.data.id);
      const selected = new Set(
        (this.data.ruleTasks || []).filter((row) => row.selected).map((row) => row.id),
      );
      const ruleTasks = (page.items || [])
        .filter((item) => item.type === 'CHECKIN')
        .map((item) => ({
          id: item.id,
          title: item.title,
          selected: selected.has(item.id),
        }));
      this.setData({ ruleTasks, ruleBusy: false });
    } catch (error) {
      this.setData({
        ruleBusy: false,
        ruleNotice: mapCompletionError(error),
      });
    }
  },

  closeRuleEditor() {
    this.setData({ showRuleEditor: false, ruleNotice: '' });
  },

  onRuleEnabled(event: WechatMiniprogram.SwitchChange) {
    this.setData({ ruleEnabled: Boolean(event.detail.value) });
  },

  toggleRuleTask(event: WechatMiniprogram.TouchEvent) {
    const id = event.currentTarget.dataset.id as string;
    if (!id) return;
    const ruleTasks = this.data.ruleTasks.map((row) =>
      row.id === id ? { ...row, selected: !row.selected } : row,
    );
    this.setData({ ruleTasks });
  },

  async saveCompletionRule() {
    if (!this.data.isOwner || this.data.ruleBusy) return;
    const input = {
      enabled: this.data.ruleEnabled,
      timezone: 'Asia/Shanghai',
      taskIds: this.data.ruleTasks.filter((row) => row.selected).map((row) => row.id),
    };
    const invalid = validateGroupCompletionRule(input);
    if (invalid) {
      this.setData({ ruleNotice: invalid });
      return;
    }
    this.setData({ ruleBusy: true, ruleNotice: '' });
    try {
      await completionService.configureGroup(this.data.id, input);
      this.setData({
        showRuleEditor: false,
        notice: '规则已保存，将于下一业务日生效',
      });
      void this.loadCompletion();
    } catch (error) {
      this.setData({ ruleNotice: mapCompletionError(error) });
    } finally {
      this.setData({ ruleBusy: false });
    }
  },
  onFeedTab(event: WechatMiniprogram.TouchEvent) {
    const tab = event.currentTarget.dataset.tab as FeedTab;
    if (!tab || tab === this.data.feedTab) {
      void this.loadFeed(true);
      return;
    }
    this.setData({
      feedTab: tab,
      feedEmptyText: feedEmptyCopy(tab),
      feedItems: [],
      feedPage: 0,
      feedHasMore: false,
      feedError: '',
      feedBusinessDate: '',
    });
    void this.loadFeed(true);
  },

  reloadFeed() {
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
      wx.showToast({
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
      const members = await groupService.members(this.data.id, 1, { pageSize: 100 });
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
    const page = reset ? 1 : this.data.feedPage + 1;
    const tab = this.data.feedTab;
    const seq = ((this as { feedSeq?: number }).feedSeq || 0) + 1;
    (this as { feedSeq?: number }).feedSeq = seq;
    this.setData({ feedLoading: true, feedError: reset ? '' : this.data.feedError });
    try {
      const guest = !authStore.getState().isAuthenticated;
      const [result, avatarByUserId] = await Promise.all([
        guest
          ? checkinFeedService.publicListByGroup(this.data.id, tab, page, FEED_PAGE_SIZE)
          : checkinFeedService.listByGroup(this.data.id, tab, page, FEED_PAGE_SIZE),
        guest ? Promise.resolve({}) : this.buildAvatarByUserId(),
      ]);
      if ((this as { feedSeq?: number }).feedSeq !== seq) return;
      const merged = mergeFeedPages(reset ? [] : this.data.feedItems, result.items || [], page);
      const withAvatars = backfillFeedAvatarUrls(merged, avatarByUserId);
      const withResolvedAvatars = await resolveFeedAvatars(withAvatars);
      const feedItems = guest ? withResolvedAvatars : await hydrateFeedLikeStates(withResolvedAvatars);
      if ((this as { feedSeq?: number }).feedSeq !== seq) return;
      this.setData({
        feedItems,
        feedPage: result.page || page,
        feedTotal: result.total || 0,
        feedHasMore: feedItems.length < (result.total || 0),
        feedBusinessDate: result.businessDate || '',
        feedEmptyText: feedEmptyCopy(tab),
        feedError: '',
      });
    } catch (error) {
      if ((this as { feedSeq?: number }).feedSeq !== seq) return;
      if (reset) {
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
      if ((this as { feedSeq?: number }).feedSeq === seq) {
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
    catch (error) { this.setData({ notice: errorText(error) }); }
    finally { this.setData({ busy: false }); }
  },
});
