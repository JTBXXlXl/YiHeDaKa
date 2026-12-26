import { showModal, showToast } from '../../utils/ui-overlay';
import {
  beginPageRequest,
  invalidatePageRequests,
  pausePageRequests,
  resumePageRequests,
  disposePageRequests,
  pageRequestsActive,
} from '../../utils/page-requests';
import {
  activityService,
  Activity,
  allowedTransitions,
  interactionCopy,
  isInviteOnlyParticipation,
  openToMembersCopy,
  participationModeLabel,
} from '../../services/activities';
import { AppError } from '../../services/http';
import { COVER_PLACEHOLDER, pickAvatarRaw, resolvePreviewUrl } from '../../services/profile-media';
import { fileService } from '../../services/files';
import { absoluteAccessUrl } from '../../services/checkin-history';
import {
  backfillFeedAvatarUrls,
  checkinFeedService,
  feedEmptyCopy,
  hydrateFeedLikeStates,
  interactionCountLabel,
  mapFeedError,
  mapPlayError,
  mergeFeedPages,
  resolveFeedAvatars,
  viewOthersClosedHint,
  type FeedItemView,
  type FeedTab,
} from '../../services/checkin-feed';
import { checkinHistoryService } from '../../services/checkin-history';
import {
  checkinInteractionService,
  likeButtonLabel,
  mapInteractionError,
} from '../../services/checkin-interactions';
import { groupService } from '../../services/groups';
import { authStore } from '../../stores/auth';
import { userProfileService } from '../../services/user-profile';
import {
  completionProgressLabel,
  completionService,
  completionStateLabel,
  completionToneClass,
  mapCompletionError,
  shouldShowCompletionBadge,
} from '../../services/completion';
import {
  canEditActivityReminders,
  defaultReminderSettings,
  harvestSubscribeQuota,
  reminderCopy,
  reminderService,
  reminderTriggerHint,
} from '../../services/reminders';
import { canNudgeActivity, nudgeCopy } from '../../services/nudges';
import { ROUTES } from '../../constants/routes';

const FEED_PAGE_SIZE = 20;

const labels = { publish: '发布活动', end: '结束活动', archive: '归档活动' };
const warnings = {
  publish: '发布后核心规则将冻结，确认发布？',
  end: '结束后不能继续提交，确认结束？',
  archive: '归档后活动不再显示在进行中列表，确认归档？',
};
type Action = keyof typeof labels;

function toLocalInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * 按活动时区展示「年月日」（不展示时分；服务端推导的时刻对用户无意义）。
 */
function formatDisplayDate(value?: string | null, timeZone = 'Asia/Shanghai'): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return String(value)
      .replace('T', ' ')
      .replace(/\.\d{3}Z$/, '')
      .replace(/Z$/, '')
      .replace(/\s+\d{1,2}:\d{2}.*$/, '');
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  const formatParts = (year: string, month: string, day: string) =>
    `${year}年${Number(month)}月${Number(day)}日`;
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    if (map.year && map.month && map.day) {
      return formatParts(map.year, map.month, map.day);
    }
  } catch {
    // fall through
  }
  const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  return formatParts(
    String(shifted.getUTCFullYear()),
    pad(shifted.getUTCMonth() + 1),
    pad(shifted.getUTCDate()),
  );
}


function activityStatusLabel(status?: string): string {
  if (status === 'DRAFT') return '草稿';
  if (status === 'PUBLISHED') return '进行中';
  if (status === 'ENDED') return '已结束';
  if (status === 'ARCHIVED') return '已归档';
  return status || '';
}

function activityStatusHint(status?: string): string {
  if (status === 'DRAFT') return '完善规则后可发布';
  if (status === 'PUBLISHED') return '活动正在进行';
  if (status === 'ENDED') return '已停止提交';
  if (status === 'ARCHIVED') return '活动已归档';
  return '';
}

function activityTypeLabel(_type?: string): string {
  return '打卡活动';
}

function activityLocalYmd(iso?: string | null): string {
  if (!iso) return '';
  const match = /^(\d{4}-\d{2}-\d{2})T/.exec(iso);
  if (match) return match[1];
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return '';
  const date = new Date(parsed);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function remainingDaysUntilEnd(endAt?: string | null): number | null {
  const end = activityLocalYmd(endAt);
  if (!end) return null;
  const endMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(end);
  if (!endMatch) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const endDate = new Date(Number(endMatch[1]), Number(endMatch[2]) - 1, Number(endMatch[3]));
  const diff = Math.round((endDate.getTime() - today.getTime()) / 86_400_000);
  if (!Number.isFinite(diff)) return null;
  return diff;
}

/** 仅展示距结束剩余天数；不展示「已完成 N 天」 */
function buildActivityProgressLabel(activity: Activity): string {
  const remaining = remainingDaysUntilEnd(activity.endAt);
  if (remaining == null) return '';
  if (remaining < 0) return '活动已结束';
  return `距离活动结束还剩 ${remaining} 天`;
}

function buildNextActionHint(action: Action | ''): string {
  if (action === 'publish') return '发布后核心规则将冻结';
  if (action === 'end') return '结束后不能继续提交';
  if (action === 'archive') return '归档后不再显示在进行中列表';
  return '';
}

/** 打卡主按钮：达上限 / 今日已完成 →「已打卡」，不再误导为「去打卡」。 */
function buildCheckinAction(input: {
  activity: Activity;
  completionState?: string;
  todaySubmissionCount?: number;
}): { checkinActionLabel: string; checkinActionDisabled: boolean; checkinDone: boolean } {
  const { activity } = input;
  if (activity.expired || activity.status === 'ENDED') {
    return {
      checkinActionLabel: activity.expired ? '活动已过期' : '活动已结束',
      checkinActionDisabled: true,
      checkinDone: false,
    };
  }
  if (activity.status !== 'PUBLISHED' || activity.type !== 'CHECKIN') {
    return { checkinActionLabel: '当前不可打卡', checkinActionDisabled: true, checkinDone: false };
  }
  const limit = Math.max(1, Number(activity.rules?.dailySubmissionLimit) || 1);
  const submissions = Math.max(0, Number(input.todaySubmissionCount) || 0);
  const state = String(input.completionState || '').toUpperCase();
  const atLimit = submissions >= limit;
  const completed = state === 'COMPLETED';
  if (atLimit || (completed && limit <= 1)) {
    return { checkinActionLabel: '已打卡', checkinActionDisabled: true, checkinDone: true };
  }
  if (!activity.capabilities?.canSubmit) {
    if (completed || submissions > 0) {
      return { checkinActionLabel: '已打卡', checkinActionDisabled: true, checkinDone: true };
    }
    return { checkinActionLabel: '当前不可打卡', checkinActionDisabled: true, checkinDone: false };
  }
  return { checkinActionLabel: '去打卡', checkinActionDisabled: false, checkinDone: false };
}

function participationUi(activity: Activity) {
  const inviteOnly = isInviteOnlyParticipation(activity);
  const canSubmit = Boolean(activity.capabilities?.canSubmit);
  const canManage = Boolean(activity.capabilities?.canManage);
  const published = activity.status === 'PUBLISHED';
  const showInviteOnlyGate =
    published && inviteOnly && !canSubmit && activity.type === 'CHECKIN';
  return {
    participationModeLabel: participationModeLabel(activity),
    inviteOnly,
    showInviteOnlyGate,
    inviteHighlight: canManage && inviteOnly && published,
    inviteLinkTitle: inviteOnly && canManage ? openToMembersCopy.manageInviteCta : '邀请伙伴',
    inviteLinkDesc: inviteOnly
      ? openToMembersCopy.inviteLinkDescClosed
      : openToMembersCopy.inviteLinkDescOpen,
    inviteOnlyGateTitle: openToMembersCopy.gateEmpty,
    inviteOnlyGateCta: openToMembersCopy.manageInviteCta,
  };
}

Page({
  data: {
    id: '',
    loading: true,
    error: '',
    notice: '',
    busy: false,
    activity: {} as Activity,
    startAtLabel: '',
    endAtLabel: '',
    canManage: false,
    nextAction: '' as Action | '',
    nextActionLabel: '',
    nextActionHint: '',
    statusLabel: '',
    statusHint: '',
    checkinWindowHint: '',
    typeLabel: '打卡活动',
    frequencyLabel: '',
    participationModeLabel: '',
    inviteOnly: false,
    showInviteOnlyGate: false,
    inviteHighlight: false,
    inviteLinkTitle: '邀请伙伴',
    inviteLinkDesc: openToMembersCopy.inviteLinkDescOpen as string,
    inviteOnlyGateTitle: openToMembersCopy.gateEmpty as string,
    inviteOnlyGateCta: openToMembersCopy.manageInviteCta as string,
    coverUrl: COVER_PLACEHOLDER,
    hasCover: false,
    overviewUrls: [] as string[],
    checkinUserCount: 0,
    targetProgressLabel: '',
    showCompletion: false,
    completionLabel: '',
    completionProgress: '',
    completionTone: '',
    completionDate: '',
    completionState: '',
    todaySubmissionCount: 0,
    checkinActionLabel: '去打卡',
    checkinActionDisabled: true,
    checkinDone: false,
    feedTab: 'today' as FeedTab,
    feedItems: [] as FeedItemView[],
    feedPage: 0,
    feedTotal: 0,
    feedHasMore: false,
    feedLoading: false,
    feedError: '',
    feedEmptyText: feedEmptyCopy('today'),
    feedBusinessDate: '',
    viewOthersHint: '',
    activePlayId: '',
    showFeedSheet: false,
    feedSheetItem: null as FeedItemView | null,
    canEditReminders: false,
    canNudge: false,
    nudgeEntryTitle: nudgeCopy.entryTitle as string,
    nudgeEntryDesc: nudgeCopy.entryDesc as string,
    canEditInteraction: false,
    canReviewReports: false,
    interactionEnabled: true,
    interactionSaving: false,
    interactionLabel: interactionCopy.switchLabel as string,
    interactionHelp: interactionCopy.switchHelp as string,
    showSubscribeReminder: false,
    showReminderSheet: false,
    reminderSaving: false,
    reminderSubscribing: false,
    systemPushEnabled: false,
    incompleteReminderEnabled: false,
    reminderTriggerHint: reminderCopy.triggerDefault as string,
    incompleteLabel: reminderCopy.incompleteLabel as string,
    incompleteHelp: reminderCopy.incompleteHelp as string,
    systemPushLabel: reminderCopy.systemPushLabel as string,
    systemPushHelp: reminderCopy.systemPushHelp as string,
    personalSheetHelp: reminderCopy.personalSheetHelp as string,
    deliveryNote: reminderCopy.deliveryNote as string,
    subscribeCta: reminderCopy.subscribeCta as string,
  },

  onLoad(options: { id?: string }) {
    resumePageRequests(this);
    if (!pageRequestsActive(this)) return;
    const now = new Date();
    const end = new Date(now.getTime() + 60 * 60 * 1000);
    this.setData({
      id: options.id || '',
      sessionStartsAt: toLocalInputValue(now),
      sessionEndsAt: toLocalInputValue(end),
    });
    void this.load();
  },

  onShow() {
    resumePageRequests(this);
    if (!pageRequestsActive(this)) return;
    this.setData({ loading: false, feedLoading: false, busy: false, interactionSaving: false });
    if (this.data.id) void this.load();
  },

  onHide() {
    pausePageRequests(this);
    this.stopFeedPlayback();
  },

  onUnload() {
    disposePageRequests(this);
    this.stopFeedPlayback();
  },

  editDraft() {
    if (!this.data.canManage || this.data.activity.status !== 'DRAFT') return;
    wx.navigateTo({ url: `${ROUTES.activityCreate}?id=${encodeURIComponent(this.data.id)}` });
  },

  editPublished() {
    if (!this.data.canManage || this.data.activity.status !== 'PUBLISHED') return;
    wx.navigateTo({
      url: `${ROUTES.activityCreate}?id=${encodeURIComponent(this.data.id)}&showEnd=1`,
    });
  },

  openEdit() {
    if (!this.data.canManage) return;
    if (this.data.activity.status === 'DRAFT') {
      this.editDraft();
      return;
    }
    if (this.data.activity.status === 'PUBLISHED') {
      this.editPublished();
    }
  },

  createInvite() {
    if (this.data.canManage && this.data.activity.status === 'PUBLISHED') {
      const inviteOnly = this.data.inviteOnly ? '&inviteOnly=1' : '';
      wx.navigateTo({
        url: `${ROUTES.inviteCreate}?type=ACTIVITY&id=${encodeURIComponent(this.data.id)}${inviteOnly}`,
      });
    }
  },

  openNudge() {
    if (!this.data.canNudge) return;
    wx.navigateTo({
      url: `${ROUTES.nudge}?activityId=${encodeURIComponent(this.data.id)}`,
    });
  },

  openContentReports() {
    if (!this.data.canReviewReports) return;
    wx.navigateTo({
      url: `${ROUTES.contentReports}?activityId=${encodeURIComponent(this.data.id)}`,
    });
  },

  async onInteractionSwitch(event: WechatMiniprogram.SwitchChange) {
    if (!pageRequestsActive(this)) return;
    if (!this.data.canEditInteraction || this.data.interactionSaving || !this.data.activity) return;
    if (this.data.busy) return;
    invalidatePageRequests(this, ['activity', 'completion', 'feed', 'reminders']);
    const next = Boolean(event.detail.value);
    const prev = this.data.interactionEnabled;
    const ticket = beginPageRequest(this, 'interaction-write', () => this.data.id);
    this.setData({ interactionEnabled: next, interactionSaving: true, notice: '' });
    try {
      const activity = this.data.activity;
      const saved = await activityService.update(this.data.id, {
        title: activity.title,
        description: activity.description || '',
        coverFileId: activity.coverFileId ?? null,
        overviewMediaFileIds: activity.overviewMediaFileIds || [],
        ...(activity.targetCheckinDays != null
          ? { targetCheckinDays: activity.targetCheckinDays }
          : {}),
        interactionEnabled: next,
        ...(activity.groupId ? { openToMembers: activity.openToMembers !== false } : {}),
      });
      if (!ticket.current()) return;
      invalidatePageRequests(this, ['activity', 'completion', 'feed', 'reminders']);
      this.applyActivity(saved);
      this.setData({ notice: next ? '已允许成员互动' : interactionCopy.closed });
      showToast({ title: '已保存', icon: 'success' });
    } catch (error) {
      if (!ticket.current()) return;
      this.setData({
        interactionEnabled: prev,
        notice: error instanceof AppError ? error.message : '互动开关保存失败',
      });
    } finally {
      if (!ticket.current()) return;
      this.setData({ interactionSaving: false });
    }
  },

  openUploadLab() {
    if (this.data.activity.status !== 'PUBLISHED' || this.data.activity.type !== 'CHECKIN') return;
    wx.navigateTo({ url: `${ROUTES.uploadLab}?activityId=${encodeURIComponent(this.data.id)}` });
  },

  // TEMP: 暂时关闭定位联调入口，保留代码便于恢复
  openLocationLab() {
    // if (this.data.activity.status !== 'PUBLISHED' || this.data.activity.type !== 'CHECKIN') return;
    // wx.navigateTo({ url: ROUTES.locationLab });
    showToast({ title: '定位功能暂未开放', icon: 'none' });
  },

  openCheckin() {
    if (
      this.data.activity.status !== 'PUBLISHED' ||
      this.data.activity.type !== 'CHECKIN' ||
      this.data.checkinActionDisabled ||
      this.data.checkinDone
    ) {
      return;
    }
    if (!this.data.activity.capabilities.canSubmit) return;
    wx.navigateTo({
      url: `${ROUTES.checkinSubmit}?activityId=${encodeURIComponent(this.data.id)}`,
    });
  },




  openSummary() {
    if (
      !this.data.canManage ||
      this.data.activity.type !== 'CHECKIN' ||
      !(this.data.activity.status === 'PUBLISHED' || this.data.activity.status === 'ENDED')
    ) {
      return;
    }
    wx.navigateTo({
      url: `${ROUTES.summary}?activityId=${encodeURIComponent(this.data.id)}`,
    });
  },

  /** 详情页已去掉提醒开关：创建者进入时确保未打卡提醒与系统推送为开启。 */
  async ensureRemindersEnabled(activity: Activity) {
    if (!pageRequestsActive(this)) return;
    if (!canEditActivityReminders(activity, authStore.getState().user?.id)) return;
    const defaults = defaultReminderSettings();
    const ticket = beginPageRequest(this, 'reminders', () => [
      this.data.id,
      this.data.activity.status,
    ]);
    try {
      const settings = await reminderService.getActivitySettings(activity.id);
      if (!ticket.current()) return;
      if (
        Boolean(settings.systemPushEnabled) === defaults.systemPushEnabled &&
        Boolean(settings.incompleteReminderEnabled) === defaults.incompleteReminderEnabled
      ) {
        this.setData({
          systemPushEnabled: defaults.systemPushEnabled,
          incompleteReminderEnabled: defaults.incompleteReminderEnabled,
        });
        return;
      }
      const saved = await reminderService.updateActivitySettings(activity.id, defaults);
      if (!ticket.current()) return;
      this.setData({
        systemPushEnabled: saved.systemPushEnabled,
        incompleteReminderEnabled: saved.incompleteReminderEnabled,
      });
    } catch {
      if (!ticket.current()) return;
      this.setData({
        systemPushEnabled: defaults.systemPushEnabled,
        incompleteReminderEnabled: defaults.incompleteReminderEnabled,
      });
    }
  },

  async load() {
    if (!pageRequestsActive(this)) return;
    invalidatePageRequests(this, ['completion', 'feed', 'reminders', 'interaction-write']);
    if (!this.data.id) {
      this.setData({ loading: false, error: '缺少活动 ID' });
      return;
    }
    const ticket = beginPageRequest(this, 'activity', () => this.data.id);
    this.setData({ loading: true, error: '' });
    try {
      const activity = await activityService.get(this.data.id);
      if (!ticket.current()) return;
      const coverUrl = await resolvePreviewUrl(activity.coverFileId);
      if (!ticket.current()) return;
      const overviewIds = activity.overviewMediaFileIds || [];
      const overviewUrls: string[] = [];
      for (const fileId of overviewIds.slice(0, 11)) {
        try {
          // 本地替身返回 /api/v1/files/local/...，不能直接给 <image>
          const src = await resolvePreviewUrl(fileId);
          if (!ticket.current()) return;
          if (src && src !== COVER_PLACEHOLDER) overviewUrls.push(src);
        } catch {
          if (!ticket.current()) return;
          // 单条失败不阻断详情
        }
      }
      this.applyActivity(activity, coverUrl, overviewUrls);
      void this.ensureRemindersEnabled(activity);
    } catch (error) {
      if (!ticket.current()) return;
      this.setData({
        canManage: false,
        canEditInteraction: false,
        canReviewReports: false,
        canEditReminders: false,
        canNudge: false,
        showSubscribeReminder: false,
        nextAction: '',
        feedItems: [],
        showCompletion: false,
        error: error instanceof AppError ? error.message : '加载失败，请检查网络后重试',
      });
    } finally {
      if (!ticket.current()) return;
      this.setData({ loading: false });
    }
  },


  applyActivity(activity: Activity, coverUrl?: string, overviewUrls?: string[]) {
    invalidatePageRequests(this, ['completion', 'feed']);
    const nextAction = (allowedTransitions(activity)[0] || '') as Action | '';
    this.setData({
      interactionSaving: false,
      activity,
      startAtLabel: formatDisplayDate(activity.startAt, activity.timezone || 'Asia/Shanghai'),
      endAtLabel: formatDisplayDate(activity.endAt, activity.timezone || 'Asia/Shanghai'),
      canManage: activity.capabilities.canManage,
      nextAction,
      nextActionLabel: nextAction ? labels[nextAction] : '',
      nextActionHint: buildNextActionHint(nextAction),
      statusLabel: activity.expired ? '已过期' : activityStatusLabel(activity.status),
      checkinWindowHint: activity.expired
        ? '活动已结束，暂无法打卡'
        : `请在活动有效日期内打卡，最多 ${activity.rules?.dailySubmissionLimit || 1} 次。`,
      statusHint: activityStatusHint(activity.status),
      typeLabel: activityTypeLabel(activity.type),
      ...participationUi(activity),
      coverUrl: coverUrl ?? this.data.coverUrl,
      hasCover: Boolean(activity.coverFileId),
      overviewUrls: overviewUrls ?? this.data.overviewUrls,
      checkinUserCount: activity.checkinUserCount || 0,
      targetProgressLabel: buildActivityProgressLabel(activity),
      viewOthersHint: viewOthersClosedHint({
        isGroupActivity: Boolean(activity.groupId),
        allowViewOthers: Boolean(activity.rules?.allowViewOthers),
      }),
      canEditReminders: canEditActivityReminders(activity, authStore.getState().user?.id),
      canNudge: canNudgeActivity(activity, authStore.getState().user?.id),
      canEditInteraction:
        activity.type === 'CHECKIN' &&
        activity.status === 'PUBLISHED' &&
        activity.ownerId === authStore.getState().user?.id,
      canReviewReports:
        activity.type === 'CHECKIN' &&
        activity.status === 'PUBLISHED' &&
        (activity.ownerId === authStore.getState().user?.id ||
          Boolean(activity.capabilities?.canManage)),
      interactionEnabled: activity.interactionEnabled !== false,
      showSubscribeReminder:
        activity.type === 'CHECKIN' &&
        activity.status === 'PUBLISHED' &&
        Boolean(activity.capabilities.canSubmit),
      reminderTriggerHint: reminderTriggerHint(activity.rules),
      ...buildCheckinAction({
        activity,
        completionState: this.data.completionState,
        todaySubmissionCount: this.data.todaySubmissionCount,
      }),
    });

    if (
      activity.type === 'CHECKIN' &&
      (activity.status === 'PUBLISHED' || activity.status === 'ENDED')
    ) {
      void this.loadCompletion();
      void this.loadFeed(true);
    } else {
      this.stopFeedPlayback();
      this.setData({
        showCompletion: false,
        completionLabel: '',
        completionProgress: '',
        completionState: '',
        todaySubmissionCount: 0,
        ...buildCheckinAction({ activity }),
        feedItems: [],
        feedPage: 0,
        feedTotal: 0,
        feedHasMore: false,
        feedError: '',
        feedBusinessDate: '',
      });
    }
  },

  async loadCompletion() {
    if (!pageRequestsActive(this)) return;
    if (!this.data.id || this.data.activity.type !== 'CHECKIN') return;
    const ticket = beginPageRequest(this, 'completion', () => [
      this.data.id,
      this.data.activity.status,
    ]);
    try {
      const status = await completionService.activity(this.data.id);
      if (!ticket.current()) return;
      const completionState = status.state || '';
      const todaySubmissionCount = Math.max(0, Number(status.validSubmissionCount) || 0);
      this.setData({
        showCompletion: shouldShowCompletionBadge(status.state),
        completionLabel: completionStateLabel(status.state, 'TASK'),
        completionProgress: completionProgressLabel(status),
        completionTone: completionToneClass(status.state),
        completionDate: status.businessDate || '',
        completionState,
        todaySubmissionCount,
        ...buildCheckinAction({
          activity: this.data.activity,
          completionState,
          todaySubmissionCount,
        }),
      });
    } catch (error) {
      if (!ticket.current()) return;
      this.setData({
        showCompletion: false,
        completionLabel: '',
        completionProgress: mapCompletionError(error),
        completionTone: 'completion--muted',
        completionDate: '',
        completionState: '',
        todaySubmissionCount: 0,
        ...buildCheckinAction({ activity: this.data.activity }),
      });
    }
  },

  onFeedTab(event: WechatMiniprogram.TouchEvent) {
    const tab = event.currentTarget.dataset.tab as FeedTab;
    if (!tab || tab === this.data.feedTab) {
      void this.loadFeed(true);
      return;
    }
    this.stopFeedPlayback();
    this.setData({
      feedTab: tab,
      feedEmptyText: feedEmptyCopy(tab),
      feedItems: [],
      feedPage: 0,
      feedHasMore: false,
      feedError: '',
      showFeedSheet: false,
      feedSheetItem: null,
    });
    void this.loadFeed(true);
  },

  reloadFeed() {
    void this.loadFeed(true);
  },

  loadMoreFeed() {
    if (!this.data.feedHasMore || this.data.feedLoading) return;
    void this.loadFeed(false);
  },

  openFeedDetail(event: WechatMiniprogram.TouchEvent) {
    const id = event.currentTarget.dataset.id as string;
    if (!id) return;
    const item = this.data.feedItems.find((row) => row.id === id);
    if (!item) return;
    this.stopFeedPlayback();
    const needPrefetch = Boolean(item.hasAudio && !item.audio);
    const sheetItem = needPrefetch ? { ...item, loadingMedia: true, playError: '' } : { ...item };
    this.setData({ showFeedSheet: true, feedSheetItem: sheetItem });
    if (needPrefetch) {
      void this.ensureFeedAudio(id);
    }
  },

  closeFeedSheet() {
    this.stopFeedPlayback();
    this.setData({ showFeedSheet: false, feedSheetItem: null });
  },

  openFeedComments(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    if (!id) return;
    this.closeFeedSheet();
    wx.navigateTo({
      url: `${ROUTES.checkinDetail}?id=${encodeURIComponent(id)}&interact=comment`,
    });
  },

  preventMove() {},

  noop() {},

  stopFeedPlayback() {
    if (!this.data.activePlayId && !this.data.feedItems.some((row) => row.audio || row.videoUrl)) {
      return;
    }
    const feedItems = this.data.feedItems.map((row) => ({
      ...row,
      audio: null,
      videoUrl: '',
      playError: '',
      loadingMedia: false,
    }));
    const feedSheetItem =
      this.data.feedSheetItem && this.data.showFeedSheet
        ? {
            ...this.data.feedSheetItem,
            audio: null,
            videoUrl: '',
            playError: '',
            loadingMedia: false,
          }
        : this.data.feedSheetItem;
    this.setData({ activePlayId: '', feedItems, feedSheetItem });
  },

  patchFeedItem(id: string, patch: Partial<FeedItemView>) {
    const feedItems = this.data.feedItems.map((row) =>
      row.id === id ? { ...row, ...patch } : row,
    );
    const feedSheetItem =
      this.data.feedSheetItem?.id === id
        ? { ...this.data.feedSheetItem, ...patch }
        : this.data.feedSheetItem;
    this.setData({ feedItems, feedSheetItem });
  },

  async buildAvatarByUserId(): Promise<Record<string, string>> {
    if (!pageRequestsActive(this)) return {};
    const ticket = beginPageRequest(this, 'feed-avatars', () => [
      this.data.id,
      this.data.activity.groupId,
    ]);
    const map: Record<string, string> = {
      ...((this as { avatarByUserId?: Record<string, string> }).avatarByUserId || {}),
    };
    const myId = authStore.getState().user?.id || '';
    let myAvatar = (authStore.getState().user?.avatarUrl || '').trim();
    try {
      const profile = await userProfileService.get();
      if (!ticket.current()) return {};
      myAvatar = (profile.avatarUrl || '').trim() || myAvatar;
    } catch {
      if (!ticket.current()) return {};
      // ignore
    }
    if (myId && myAvatar) map[myId] = myAvatar;
    const groupId = String(this.data.activity?.groupId || '').trim();
    if (groupId) {
      try {
        const members = await groupService.members(groupId, 1, { pageSize: 100 });
        if (!ticket.current()) return {};
        (members.items || []).forEach((member) => {
          const avatar =
            pickAvatarRaw(member as unknown as Record<string, unknown>) ||
            (member.avatarUrl || '').trim();
          if (member.userId && avatar) map[member.userId] = avatar;
        });
      } catch {
        if (!ticket.current()) return {};
        // ignore
      }
    }
    (this as { avatarByUserId?: Record<string, string> }).avatarByUserId = map;
    return map;
  },

  async loadFeed(reset: boolean) {
    if (!pageRequestsActive(this)) return;
    if (!this.data.id) return;
    if (this.data.feedLoading && !reset) return;
    const page = reset ? 1 : this.data.feedPage + 1;
    if (!reset && !this.data.feedHasMore) return;
    const tab = this.data.feedTab;
    const activityId = this.data.id;
    const seq = ((this as { feedSeq?: number }).feedSeq || 0) + 1;
    (this as { feedSeq?: number }).feedSeq = seq;
    const ticket = beginPageRequest(this, 'feed', () => [
      this.data.id,
      this.data.feedTab,
      this.data.activity.status,
    ]);
    this.setData({ feedLoading: true, feedError: reset ? '' : this.data.feedError });
    try {
      const [result, avatarByUserId] = await Promise.all([
        checkinFeedService.list(activityId, tab, page, FEED_PAGE_SIZE),
        this.buildAvatarByUserId(),
      ]);
      if (!ticket.current()) return;
      if ((this as { feedSeq?: number }).feedSeq !== seq) return;
      const merged = mergeFeedPages(reset ? [] : this.data.feedItems, result.items || [], page);
      const withAvatars = backfillFeedAvatarUrls(merged, avatarByUserId);
      const withResolvedAvatars = await resolveFeedAvatars(withAvatars);
      if (!ticket.current()) return;
      const feedItems = await hydrateFeedLikeStates(withResolvedAvatars);
      if (!ticket.current()) return;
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
      if (!ticket.current()) return;
      if ((this as { feedSeq?: number }).feedSeq !== seq) return;
      if (reset) {
        this.setData({
          feedItems: [],
          feedPage: 0,
          feedTotal: 0,
          feedHasMore: false,
          feedError: mapFeedError(error),
        });
      } else {
        this.setData({ feedError: mapFeedError(error) });
      }
    } finally {
      if (!ticket.current()) return;
      if ((this as { feedSeq?: number }).feedSeq === seq) {
        this.setData({ feedLoading: false });
      }
    }
  },

  async ensureFeedAudio(id: string) {
    if (!pageRequestsActive(this)) return;
    const ticket = beginPageRequest(this, 'feed-audio', () => [
      this.data.id,
      this.data.activity.status,
    ]);
    const current = this.data.feedItems.find((row) => row.id === id);
    if (!current || current.audio || current.loadingMedia) return;
    this.patchFeedItem(id, { loadingMedia: true, playError: '' });
    try {
      const detail = await checkinHistoryService.detail(id);
      if (!ticket.current()) return;
      const audio = detail.version?.audio || null;
      if (!audio?.fileId || audio.canPlay === false) {
        this.patchFeedItem(id, { loadingMedia: false, playError: '暂时无法播放' });
        return;
      }
      this.patchFeedItem(id, { audio, loadingMedia: false, playError: '', videoUrl: '' });
      this.setData({ activePlayId: id });
    } catch (error) {
      if (!ticket.current()) return;
      this.patchFeedItem(id, { loadingMedia: false, playError: mapPlayError(error) });
    }
  },

  async playFeedAudio(event: WechatMiniprogram.TouchEvent) {
    if (!pageRequestsActive(this)) return;
    const ticket = beginPageRequest(this, 'play-audio', () => this.data.id);
    const id = event.currentTarget.dataset.id as string;
    if (!id) return;
    await this.ensureFeedAudio(id);
    if (!ticket.current()) return;
  },

  async playFeedVideo(event: WechatMiniprogram.TouchEvent) {
    if (!pageRequestsActive(this)) return;
    const ticket = beginPageRequest(this, 'play-video', () => [
      this.data.id,
      this.data.activity.status,
    ]);
    const id = event.currentTarget.dataset.id as string;
    if (!id) return;
    const current = this.data.feedItems.find((row) => row.id === id);
    if (!current) return;
    if (this.data.activePlayId === id && current.videoUrl) return;
    this.stopFeedPlayback();
    this.patchFeedItem(id, { loadingMedia: true, playError: '' });
    try {
      const detail = await checkinHistoryService.detail(id);
      if (!ticket.current()) return;
      const video = (detail.version?.files || []).find(
        (file) => file.category === 'VIDEO' || /^video\//i.test(file.mimeType || ''),
      );
      if (!video?.id) {
        this.patchFeedItem(id, { loadingMedia: false, playError: '暂时无法播放' });
        return;
      }
      const access = await fileService.access(video.id, 'PREVIEW');
      if (!ticket.current()) return;
      const videoUrl = absoluteAccessUrl(access.url || '');
      if (!videoUrl) {
        this.patchFeedItem(id, { loadingMedia: false, playError: '暂时无法播放' });
        return;
      }
      this.patchFeedItem(id, {
        videoUrl,
        loadingMedia: false,
        playError: '',
        audio: null,
      });
      this.setData({ activePlayId: id });
    } catch (error) {
      if (!ticket.current()) return;
      this.patchFeedItem(id, { loadingMedia: false, playError: mapPlayError(error) });
    }
  },

  onFeedVideoError() {
    const id = this.data.activePlayId;
    if (!id) return;
    this.patchFeedItem(id, { videoUrl: '', playError: '暂时无法播放' });
  },

  async toggleFeedLike(event: WechatMiniprogram.TouchEvent) {
    if (!pageRequestsActive(this)) return;
    const ticket = beginPageRequest(this, 'feed-like', () => this.data.id);
    const id = event.currentTarget.dataset.id as string;
    if (!id) return;
    const current = this.data.feedItems.find((row) => row.id === id);
    if (!current || current.likeBusy) return;
    this.patchFeedItem(id, { likeBusy: true, playError: '' });
    const prev = {
      likedByMe: current.likedByMe,
      likeCount: current.likeCount,
      likeLabel: current.likeLabel,
      interactionLabel: current.interactionLabel,
    };
    try {
      // feed 不返回 likedByMe：先读摘要再切换，避免误点赞
      const snapshot = await checkinInteractionService.detail(id);
      if (!ticket.current()) return;
      const nextLiked = !snapshot.likedByMe;
      const optimisticCount = Math.max(0, (snapshot.likeCount || 0) + (nextLiked ? 1 : -1));
      this.patchFeedItem(id, {
        likedByMe: nextLiked,
        likeStateKnown: true,
        likeCount: optimisticCount,
        likeLabel: likeButtonLabel(nextLiked, optimisticCount),
        interactionLabel: interactionCountLabel(optimisticCount, current.commentCount),
      });
      const result = nextLiked
        ? await checkinInteractionService.like(id)
        : await checkinInteractionService.unlike(id);
      if (!ticket.current()) return;
      const likeCount = result.likeCount;
      const liked = Boolean(result.liked);
      this.patchFeedItem(id, {
        likeBusy: false,
        likedByMe: liked,
        likeStateKnown: true,
        likeCount,
        likeLabel: likeButtonLabel(liked, likeCount),
        interactionLabel: interactionCountLabel(likeCount, current.commentCount),
        playError: '',
      });
    } catch (error) {
      if (!ticket.current()) return;
      this.patchFeedItem(id, {
        likeBusy: false,
        likedByMe: prev.likedByMe,
        likeCount: prev.likeCount,
        likeLabel: prev.likeLabel,
        interactionLabel: prev.interactionLabel,
        playError: mapInteractionError(error),
      });
    }
  },

  previewOverview(event: WechatMiniprogram.TouchEvent) {
    const url = event.currentTarget.dataset.url as string;
    if (!url || !this.data.overviewUrls.length) return;
    wx.previewImage({ current: url, urls: this.data.overviewUrls });
  },

  async confirmTransition() {
    const action = this.data.nextAction;
    if (!action || this.data.busy) return;
    // 在确认弹窗前采集额度，保住点击手势链
    await harvestSubscribeQuota();
    // 发布直接执行；结束/归档仍二次确认
    if (action === 'publish') {
      void this.transition(action);
      return;
    }
    showModal({
      title: labels[action],
      content: warnings[action],
      success: ({ confirm }) => {
        if (confirm) void this.transition(action);
      },
    });
  },

  async transition(action: Action) {
    if (!pageRequestsActive(this)) return;
    if (this.data.busy) return;
    invalidatePageRequests(this, ['activity', 'completion', 'feed', 'reminders', 'interaction-write']);
    const ticket = beginPageRequest(this, 'transition', () => this.data.id);
    this.setData({ busy: true, notice: '' });
    try {
      const activity = await activityService.transition(this.data.id, action);
      if (!ticket.current()) return;
      invalidatePageRequests(this, ['activity', 'completion', 'feed', 'reminders', 'interaction-write']);
      this.applyActivity(activity);
    } catch (error) {
      if (!ticket.current()) return;
      this.setData({ notice: error instanceof AppError ? error.message : '操作失败，请重试' });
      void this.load();
    } finally {
      if (!ticket.current()) return;
      this.setData({ busy: false });
    }
  },
});
