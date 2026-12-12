import {
  activityService,
  Activity,
  allowedTransitions,
  formatRuleVersionHint,
  interactionCopy,
  isInviteOnlyParticipation,
  openToMembersCopy,
  participationModeLabel,
} from '../../services/activities';
import { canConfigureMakeup } from '../../services/makeup';
import { AppError } from '../../services/http';
import { COVER_PLACEHOLDER, pickAvatarRaw, resolvePreviewUrl } from '../../services/profile-media';
import { fileService } from '../../services/files';
import { absoluteAccessUrl } from '../../services/checkin-history';
import {
  canCreateSigninSession,
  canOneTapSignin,
  mapSigninError,
  signinService,
  signinSessionCache,
  validateCreateSession,
} from '../../services/signin';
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
  mapReminderError,
  reminderCopy,
  reminderService,
  reminderTriggerHint,
  requestSubscribeAndReport,
  type ActivityReminderSettings,
} from '../../services/reminders';
import { canNudgeActivity, nudgeCopy } from '../../services/nudges';
import { newIdempotencyKey } from '../../utils/idempotency';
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
 * 按活动时区还原创建时选择的「年月日 时:分」，不展示 ISO 的 T。
 * 创建页固定写入 Asia/Shanghai（+08:00），详情展示必须同区，避免设备时区把时间改偏。
 */
function formatDisplayDateTime(value?: string | null, timeZone = 'Asia/Shanghai'): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return String(value).replace('T', ' ').replace(/\.\d{3}Z$/, '').replace(/Z$/, '');
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  const formatParts = (year: string, month: string, day: string, hour: string, minute: string) =>
    `${year}年${Number(month)}月${Number(day)}日 ${hour}:${minute}`;
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);
    const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    if (map.year && map.month && map.day && map.hour && map.minute) {
      return formatParts(map.year, map.month, map.day, map.hour, map.minute);
    }
  } catch {
    // fall through
  }
  // Intl 不可用时：按东八区偏移还原（与创建页 toOffsetIso 一致）
  const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  return formatParts(
    String(shifted.getUTCFullYear()),
    pad(shifted.getUTCMonth() + 1),
    pad(shifted.getUTCDate()),
    pad(shifted.getUTCHours()),
    pad(shifted.getUTCMinutes()),
  );
}

function localInputToIso(value: string): string {
  const trimmed = (value || '').trim();
  if (!trimmed) return '';
  // 展示用空格分隔；解析时转回可被 Date.parse 识别的本地时间
  const normalized = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T');
  const parsed = Date.parse(normalized);
  if (!Number.isFinite(parsed)) return '';
  return new Date(parsed).toISOString();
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

function activityTypeLabel(type?: string): string {
  return type === 'SIGNIN' ? '签到活动' : '打卡活动';
}

function activityFrequencyLabel(frequencyType?: string): string {
  if (!frequencyType) return '';
  if (frequencyType === 'DAILY') return '每日';
  if (frequencyType === 'WEEKLY') return '每周';
  if (frequencyType === 'MONTHLY') return '每月';
  return '自定义日期';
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

/** 用「距离活动结束还剩 N 天」替换原「目标 N 天」表述 */
function buildActivityProgressLabel(activity: Activity): string {
  const remaining = remainingDaysUntilEnd(activity.endAt);
  const remainingText =
    remaining == null
      ? ''
      : remaining < 0
        ? '活动已结束'
        : `距离活动结束还剩 ${remaining} 天`;

  const target = activity.targetCheckinDays;
  const done = Math.max(0, Number(activity.targetCheckinCompletedDays) || 0);
  const hasTarget = target != null && Number.isInteger(target) && target >= 1;

  if (hasTarget) {
    if (done >= (target as number)) {
      return remainingText ? `目标已达成 · ${remainingText}` : `目标已达成 · ${target} 天`;
    }
    const doneText = `已完成 ${done} 天`;
    if (remainingText) return `${remainingText} · ${doneText}`;
    return `目标 ${target} 天 · ${doneText}`;
  }

  return remainingText;
}

function buildDailyCheckinLabel(activity: Activity): string {
  if (activity.type !== 'CHECKIN') return '';
  const dailyLimit = activity.rules?.dailySubmissionLimit != null ? activity.rules.dailySubmissionLimit : 1;
  return `${dailyLimit}次`;
}

function buildCycleLabel(activity: Activity): string {
  return activityFrequencyLabel(activity.rules?.frequencyType);
}

function buildNextActionHint(action: Action | ''): string {
  if (action === 'publish') return '发布后核心规则将冻结';
  if (action === 'end') return '结束后不能继续提交';
  if (action === 'archive') return '归档后不再显示在进行中列表';
  return '';
}

function participationUi(activity: Activity) {
  const inviteOnly = isInviteOnlyParticipation(activity);
  const canSubmit = Boolean(activity.capabilities?.canSubmit);
  const canManage = Boolean(activity.capabilities?.canManage);
  const published = activity.status === 'PUBLISHED';
  const showInviteOnlyGate =
    published && inviteOnly && !canSubmit && (activity.type === 'CHECKIN' || activity.type === 'SIGNIN');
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
  createKey: '',
  data: {
    id: '',
    loading: true,
    error: '',
    notice: '',
    busy: false,
    activity: {} as Activity,
    startAtLabel: '',
    endAtLabel: '',
    dailyCheckinLabel: '',
    cycleLabel: '',
    canManage: false,
    canManageMakeup: false,
    nextAction: '' as Action | '',
    nextActionLabel: '',
    nextActionHint: '',
    statusLabel: '',
    statusHint: '',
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
    isSignin: false,
    canCreateSession: false,
    canJoinSignin: false,
    cachedSessionId: '',
    sessionTitle: '本场签到',
    sessionStartsAt: '',
    sessionEndsAt: '',
    coverUrl: COVER_PLACEHOLDER,
    hasCover: false,
    overviewUrls: [] as string[],
    checkinUserCount: 0,
    targetProgressLabel: '',
    ruleVersionHint: '',
    showCompletion: false,
    completionLabel: '',
    completionProgress: '',
    completionTone: '',
    completionDate: '',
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
    if (this.data.id) void this.load();
  },

  onHide() {
    this.stopFeedPlayback();
  },

  onUnload() {
    this.stopFeedPlayback();
  },

  onSessionTitle(event: WechatMiniprogram.Input) {
    this.setData({ sessionTitle: event.detail.value });
  },

  onSessionStart(event: WechatMiniprogram.Input) {
    this.setData({ sessionStartsAt: event.detail.value });
  },

  onSessionEnd(event: WechatMiniprogram.Input) {
    this.setData({ sessionEndsAt: event.detail.value });
  },

  editDraft() {
    if (!this.data.canManage || this.data.activity.status !== 'DRAFT') return;
    wx.navigateTo({ url: `${ROUTES.activityCreate}?id=${encodeURIComponent(this.data.id)}` });
  },

  editPublished() {
    if (!this.data.canManage || this.data.activity.status !== 'PUBLISHED') return;
    wx.navigateTo({ url: `${ROUTES.activityCreate}?id=${encodeURIComponent(this.data.id)}` });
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

  openReminderSheet() {
    const canPersonal =
      this.data.activity.status === 'PUBLISHED' && this.data.activity.type === 'CHECKIN';
    if (!canPersonal && !this.data.canEditReminders) return;
    this.setData({ showReminderSheet: true });
  },

  closeReminderSheet() {
    this.setData({ showReminderSheet: false });
  },

  openPersonalReminder() {
    if (this.data.activity.status !== 'PUBLISHED' || this.data.activity.type !== 'CHECKIN') return;
    this.setData({ showReminderSheet: false });
    wx.navigateTo({
      url: `${ROUTES.personalReminder}?activityId=${encodeURIComponent(this.data.id)}`,
    });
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
    if (!this.data.canEditInteraction || this.data.interactionSaving || !this.data.activity) return;
    const next = Boolean(event.detail.value);
    const prev = this.data.interactionEnabled;
    this.setData({ interactionEnabled: next, interactionSaving: true, notice: '' });
    try {
      const activity = this.data.activity;
      const saved = await activityService.update(this.data.id, {
        title: activity.title,
        description: activity.description || '',
        coverFileId: activity.coverFileId ?? null,
        overviewMediaFileIds: activity.overviewMediaFileIds || [],
        targetCheckinDays: activity.targetCheckinDays ?? null,
        interactionEnabled: next,
        ...(activity.groupId ? { openToMembers: activity.openToMembers !== false } : {}),
      });
      this.setData({
        activity: saved,
        interactionEnabled: saved.interactionEnabled !== false,
        notice: next ? '已允许成员互动' : interactionCopy.closed,
      });
      wx.showToast({ title: '已保存', icon: 'success' });
    } catch (error) {
      this.setData({
        interactionEnabled: prev,
        notice: error instanceof AppError ? error.message : '互动开关保存失败',
      });
    } finally {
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
    wx.showToast({ title: '定位功能暂未开放', icon: 'none' });
  },

  openCheckin() {
    if (
      this.data.activity.status !== 'PUBLISHED' ||
      this.data.activity.type !== 'CHECKIN' ||
      !this.data.activity.capabilities.canSubmit
    ) {
      return;
    }
    wx.navigateTo({
      url: `${ROUTES.checkinSubmit}?activityId=${encodeURIComponent(this.data.id)}`,
    });
  },

  openMakeupApply() {
    if (
      !(this.data.activity.status === 'PUBLISHED' || this.data.activity.status === 'ENDED') ||
      this.data.activity.type !== 'CHECKIN' ||
      !this.data.activity.capabilities.canSubmit
    ) {
      return;
    }
    wx.navigateTo({
      url: `${ROUTES.makeupApply}?activityId=${encodeURIComponent(this.data.id)}`,
    });
  },

  openMakeupRule() {
    if (!canConfigureMakeup(this.data.activity)) return;
    wx.navigateTo({
      url: `${ROUTES.makeupRule}?activityId=${encodeURIComponent(this.data.id)}`,
    });
  },

  openMakeupReview() {
    if (!canConfigureMakeup(this.data.activity)) return;
    wx.navigateTo({
      url: `${ROUTES.makeupRequests}?mode=activity&activityId=${encodeURIComponent(this.data.id)}`,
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

  openCachedSession() {
    if (!this.data.cachedSessionId) return;
    wx.navigateTo({
      url: `${ROUTES.signinHost}?sessionId=${encodeURIComponent(this.data.cachedSessionId)}&activityId=${encodeURIComponent(this.data.id)}&title=${encodeURIComponent(this.data.activity.title || '')}`,
    });
  },

  openJoinSignin() {
    if (!this.data.canJoinSignin) return;
    const sessionQuery = this.data.cachedSessionId
      ? `&sessionId=${encodeURIComponent(this.data.cachedSessionId)}`
      : '';
    wx.navigateTo({
      url: `${ROUTES.signinJoin}?activityId=${encodeURIComponent(this.data.id)}${sessionQuery}`,
    });
  },

  async createSession() {
    if (this.data.busy || !this.data.canCreateSession) return;
    const startsAt = localInputToIso(this.data.sessionStartsAt);
    const endsAt = localInputToIso(this.data.sessionEndsAt);
    const input = {
      title: this.data.sessionTitle.trim() || '本场签到',
      startsAt,
      endsAt,
    };
    const invalid = validateCreateSession(input);
    if (invalid) {
      this.setData({ notice: invalid });
      return;
    }
    this.setData({ busy: true, notice: '' });
    try {
      await harvestSubscribeQuota();
      if (!this.createKey) this.createKey = await newIdempotencyKey('signin-session');
      const session = await signinService.createSession(this.data.id, input, this.createKey);
      this.createKey = '';
      signinSessionCache.save(this.data.id, session.id);
      this.setData({ cachedSessionId: session.id });
      wx.navigateTo({
        url: `${ROUTES.signinHost}?sessionId=${encodeURIComponent(session.id)}&activityId=${encodeURIComponent(this.data.id)}&title=${encodeURIComponent(session.title)}`,
      });
    } catch (error) {
      this.setData({ notice: mapSigninError(error) });
      const msg = mapSigninError(error);
      if (!/超时|网络/.test(msg)) this.createKey = '';
    } finally {
      this.setData({ busy: false });
    }
  },

  async loadReminders(activity: Activity) {
    if (!canEditActivityReminders(activity, authStore.getState().user?.id)) {
      this.setData({
        systemPushEnabled: false,
        incompleteReminderEnabled: false,
      });
      return;
    }
    try {
      const settings = await reminderService.getActivitySettings(activity.id);
      this.setData({
        systemPushEnabled: Boolean(settings.systemPushEnabled),
        incompleteReminderEnabled: Boolean(settings.incompleteReminderEnabled),
      });
    } catch {
      const defaults = defaultReminderSettings();
      this.setData({
        systemPushEnabled: defaults.systemPushEnabled,
        incompleteReminderEnabled: defaults.incompleteReminderEnabled,
      });
    }
  },

  onReminderSwitch(event: WechatMiniprogram.SwitchChange) {
    const field = (event.currentTarget.dataset as { field?: string }).field;
    if (field !== 'systemPushEnabled' && field !== 'incompleteReminderEnabled') return;
    this.setData({ [field]: Boolean(event.detail.value) } as Partial<WechatMiniprogram.IAnyObject>);
  },

  async saveReminders() {
    if (!this.data.canEditReminders || this.data.reminderSaving) return;
    const body: ActivityReminderSettings = {
      systemPushEnabled: this.data.systemPushEnabled,
      incompleteReminderEnabled: this.data.incompleteReminderEnabled,
    };
    this.setData({ reminderSaving: true, notice: '' });
    try {
      const saved = await reminderService.updateActivitySettings(this.data.id, body);
      this.setData({
        systemPushEnabled: saved.systemPushEnabled,
        incompleteReminderEnabled: saved.incompleteReminderEnabled,
        notice: reminderCopy.switchSaved,
      });
      wx.showToast({ title: reminderCopy.switchSaved, icon: 'none' });
    } catch (error) {
      const message = mapReminderError(error);
      this.setData({ notice: message });
      wx.showToast({ title: message, icon: 'none' });
    } finally {
      this.setData({ reminderSaving: false });
    }
  },

  async onSubscribeReminder() {
    if (this.data.reminderSubscribing) return;
    this.setData({ reminderSubscribing: true, notice: '' });
    try {
      const result = await requestSubscribeAndReport();
      this.setData({ notice: result.message });
      wx.showToast({ title: result.message, icon: 'none' });
    } catch (error) {
      const message = mapReminderError(error);
      this.setData({ notice: message });
      wx.showToast({ title: message, icon: 'none' });
    } finally {
      this.setData({ reminderSubscribing: false });
    }
  },

  async load() {
    if (!this.data.id) {
      this.setData({ loading: false, error: '缺少活动 ID' });
      return;
    }
    this.setData({ loading: true, error: '' });
    try {
      const activity = await activityService.get(this.data.id);
      const nextAction = (allowedTransitions(activity)[0] || '') as Action | '';
      const coverUrl = await resolvePreviewUrl(activity.coverFileId);
      const overviewIds = activity.overviewMediaFileIds || [];
      const overviewUrls: string[] = [];
      for (const fileId of overviewIds.slice(0, 11)) {
        try {
          // 本地替身返回 /api/v1/files/local/...，不能直接给 <image>
          const src = await resolvePreviewUrl(fileId);
          if (src && src !== COVER_PLACEHOLDER) overviewUrls.push(src);
        } catch {
          // 单条失败不阻断详情
        }
      }
      this.setData({
        activity,
        startAtLabel: formatDisplayDateTime(activity.startAt, activity.timezone || 'Asia/Shanghai'),
        endAtLabel: formatDisplayDateTime(activity.endAt, activity.timezone || 'Asia/Shanghai'),
        dailyCheckinLabel: buildDailyCheckinLabel(activity),
        cycleLabel: buildCycleLabel(activity),
        canManage: activity.capabilities.canManage,
        canManageMakeup: canConfigureMakeup(activity),
        nextAction,
        nextActionLabel: nextAction ? labels[nextAction] : '',
        nextActionHint: buildNextActionHint(nextAction),
        statusLabel: activityStatusLabel(activity.status),
        statusHint: activityStatusHint(activity.status),
        typeLabel: activityTypeLabel(activity.type),
        frequencyLabel: activityFrequencyLabel(activity.rules?.frequencyType),
        ...participationUi(activity),
        isSignin: activity.type === 'SIGNIN',
        canCreateSession: canCreateSigninSession(activity),
        canJoinSignin: canOneTapSignin(activity),
        cachedSessionId: signinSessionCache.load(this.data.id),
        coverUrl,
        hasCover: Boolean(activity.coverFileId),
        overviewUrls,
        checkinUserCount: activity.checkinUserCount || 0,
        targetProgressLabel: buildActivityProgressLabel(activity),
        ruleVersionHint: formatRuleVersionHint(activity.ruleVersion),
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
      });
      void this.loadReminders(activity);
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
          feedItems: [],
          feedPage: 0,
          feedTotal: 0,
          feedHasMore: false,
          feedError: '',
          feedBusinessDate: '',
        });
      }
    } catch (error) {
      this.setData({
        error: error instanceof AppError ? error.message : '加载失败，请检查网络后重试',
      });
    } finally {
      this.setData({ loading: false });
    }
  },

  async loadCompletion() {
    if (!this.data.id || this.data.activity.type !== 'CHECKIN') return;
    try {
      const status = await completionService.activity(this.data.id);
      this.setData({
        showCompletion: shouldShowCompletionBadge(status.state),
        completionLabel: completionStateLabel(status.state, 'TASK'),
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
    const groupId = String(this.data.activity?.groupId || '').trim();
    if (groupId) {
      try {
        const members = await groupService.members(groupId, 1, { pageSize: 100 });
        (members.items || []).forEach((member) => {
          const avatar =
            pickAvatarRaw(member as unknown as Record<string, unknown>) || (member.avatarUrl || '').trim();
          if (member.userId && avatar) map[member.userId] = avatar;
        });
      } catch {
        // ignore
      }
    }
    (this as { avatarByUserId?: Record<string, string> }).avatarByUserId = map;
    return map;
  },

  async loadFeed(reset: boolean) {
    if (!this.data.id) return;
    if (this.data.feedLoading && !reset) return;
    const page = reset ? 1 : this.data.feedPage + 1;
    if (!reset && !this.data.feedHasMore) return;
    const tab = this.data.feedTab;
    const activityId = this.data.id;
    const seq = ((this as { feedSeq?: number }).feedSeq || 0) + 1;
    (this as { feedSeq?: number }).feedSeq = seq;
    this.setData({ feedLoading: true, feedError: reset ? '' : this.data.feedError });
    try {
      const [result, avatarByUserId] = await Promise.all([
        checkinFeedService.list(activityId, tab, page, FEED_PAGE_SIZE),
        this.buildAvatarByUserId(),
      ]);
      if ((this as { feedSeq?: number }).feedSeq !== seq) return;
      const merged = mergeFeedPages(reset ? [] : this.data.feedItems, result.items || [], page);
      const withAvatars = backfillFeedAvatarUrls(merged, avatarByUserId);
      const withResolvedAvatars = await resolveFeedAvatars(withAvatars);
      const feedItems = await hydrateFeedLikeStates(withResolvedAvatars);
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
          feedError: mapFeedError(error),
        });
      } else {
        this.setData({ feedError: mapFeedError(error) });
      }
    } finally {
      if ((this as { feedSeq?: number }).feedSeq === seq) {
        this.setData({ feedLoading: false });
      }
    }
  },

  async ensureFeedAudio(id: string) {
    const current = this.data.feedItems.find((row) => row.id === id);
    if (!current || current.audio || current.loadingMedia) return;
    this.patchFeedItem(id, { loadingMedia: true, playError: '' });
    try {
      const detail = await checkinHistoryService.detail(id);
      const audio = detail.version?.audio || null;
      if (!audio?.fileId || audio.canPlay === false) {
        this.patchFeedItem(id, { loadingMedia: false, playError: '暂时无法播放' });
        return;
      }
      this.patchFeedItem(id, { audio, loadingMedia: false, playError: '', videoUrl: '' });
      this.setData({ activePlayId: id });
    } catch (error) {
      this.patchFeedItem(id, { loadingMedia: false, playError: mapPlayError(error) });
    }
  },

  async playFeedAudio(event: WechatMiniprogram.TouchEvent) {
    const id = event.currentTarget.dataset.id as string;
    if (!id) return;
    await this.ensureFeedAudio(id);
  },

  async playFeedVideo(event: WechatMiniprogram.TouchEvent) {
    const id = event.currentTarget.dataset.id as string;
    if (!id) return;
    const current = this.data.feedItems.find((row) => row.id === id);
    if (!current) return;
    if (this.data.activePlayId === id && current.videoUrl) return;
    this.stopFeedPlayback();
    this.patchFeedItem(id, { loadingMedia: true, playError: '' });
    try {
      const detail = await checkinHistoryService.detail(id);
      const video = (detail.version?.files || []).find(
        (file) => file.category === 'VIDEO' || /^video\//i.test(file.mimeType || ''),
      );
      if (!video?.id) {
        this.patchFeedItem(id, { loadingMedia: false, playError: '暂时无法播放' });
        return;
      }
      const access = await fileService.access(video.id, 'PREVIEW');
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
      this.patchFeedItem(id, { loadingMedia: false, playError: mapPlayError(error) });
    }
  },

  onFeedVideoError() {
    const id = this.data.activePlayId;
    if (!id) return;
    this.patchFeedItem(id, { videoUrl: '', playError: '暂时无法播放' });
  },

  async toggleFeedLike(event: WechatMiniprogram.TouchEvent) {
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
    wx.showModal({
      title: labels[action],
      content: warnings[action],
      success: ({ confirm }) => {
        if (confirm) void this.transition(action);
      },
    });
  },

  async transition(action: Action) {
    if (this.data.busy) return;
    this.setData({ busy: true, notice: '' });
    try {
      const activity = await activityService.transition(this.data.id, action);
      const nextAction = (allowedTransitions(activity)[0] || '') as Action | '';
      this.setData({
        activity,
        startAtLabel: formatDisplayDateTime(activity.startAt, activity.timezone || 'Asia/Shanghai'),
        endAtLabel: formatDisplayDateTime(activity.endAt, activity.timezone || 'Asia/Shanghai'),
        dailyCheckinLabel: buildDailyCheckinLabel(activity),
        cycleLabel: buildCycleLabel(activity),
        canManage: activity.capabilities.canManage,
        canManageMakeup: canConfigureMakeup(activity),
        nextAction,
        nextActionLabel: nextAction ? labels[nextAction] : '',
        nextActionHint: buildNextActionHint(nextAction),
        statusLabel: activityStatusLabel(activity.status),
        statusHint: activityStatusHint(activity.status),
        typeLabel: activityTypeLabel(activity.type),
        frequencyLabel: activityFrequencyLabel(activity.rules?.frequencyType),
        isSignin: activity.type === 'SIGNIN',
        canCreateSession: canCreateSigninSession(activity),
        canJoinSignin: canOneTapSignin(activity),
        ...participationUi(activity),
        targetProgressLabel: buildActivityProgressLabel(activity),
      });
    } catch (error) {
      this.setData({ notice: error instanceof AppError ? error.message : '操作失败，请重试' });
      void this.load();
    } finally {
      this.setData({ busy: false });
    }
  },
});
