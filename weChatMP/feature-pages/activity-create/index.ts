import { showModal, showToast } from '../../utils/ui-overlay';
import { fileService } from '../../services/files';
import { authStore } from '../../stores/auth';
import { runPostSuccess, navigateAfterSuccess, tryAfterSuccess } from '../../utils/post-success';
import {
  activityService,
  ActivityRules,
  CreateActivityInput,
  DEFAULT_READING_AUDIO,
  OVERVIEW_MEDIA_MAX,
  allowedTransitions,
  defaultRules,
  formatRuleVersionHint,
  toWritableRules,
  validateActivity,
  validateTargetCheckinDays,
  type PublishedActivityUpdateInput,
} from '../../services/activities';
import { newIdempotencyKey } from '../../utils/idempotency';
import { ROUTES } from '../../constants/routes';
import { AppError } from '../../services/http';
import {
  COVER_PLACEHOLDER,
  formatBytes,
  resolvePreviewUrl,
  uploadOverviewMedia,
  uploadProfileImage,
} from '../../services/profile-media';
import { uploadService } from '../../services/uploads';
import { planService, type Plan } from '../../services/plans';
import {
  defaultReminderSettings,
  mapReminderError,
  reminderCopy,
  reminderService,
  reminderTriggerHint,
} from '../../services/reminders';
import {
  TimeRange,
  TimeValue,
  buildTimeOnlyRange,
  formatDate,
  formatTimeDisplay,
  timeStringFromValue,
  timeValueFromString,
  validateEndTimeOnly,
} from '../shared/datetime-picker';

const DEFAULT_TIMEZONE = 'Asia/Shanghai';

type PickerTarget = 'dailyStart' | 'dailyEnd';
type PickerMode = 'time';

function nowParts(): { date: string; time: string } {
  return fromIso(new Date().toISOString(), DEFAULT_TIMEZONE);
}

function fromIso(iso?: string | null, timezone = DEFAULT_TIMEZONE, exclusiveEnd = false): { date: string; time: string } {
  if (!iso) return { date: '', time: '' };
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return { date: '', time: '' };
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(parsed - (exclusiveEnd ? 1 : 0))).map(part => [part.type, part.value]));
    return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
  } catch {
    throw new AppError('活动时区无法解析，请重新加载活动', 'INVALID_RESPONSE');
  }
}

const TIME_ONLY_RANGE = buildTimeOnlyRange();

function parseLocalYmd(date: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return null;
  const result = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return result.toISOString().slice(0, 10) === date ? result : null;
}

/** 含首尾的自然日天数 */
function inclusiveDayCount(startDate: string, endDate: string): number {
  const start = parseLocalYmd(startDate);
  const end = parseLocalYmd(endDate);
  if (!start || !end || end.getTime() < start.getTime()) return 0;
  return Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
}

function displayTime(time: string): string {
  if (!time) return '';
  return formatTimeDisplay(TIME_ONLY_RANGE, timeValueFromString(TIME_ONLY_RANGE, time));
}

function buildHeroCopy(options: {
  editingId: string;
  groupId: string;
  publishedLocked: boolean;
}) {
  if (options.publishedLocked) {
    return {
      heroMark: 'EDIT',
      heroTitle: '资料与目标',
      heroSub: '已发布活动可改资料；时间规则已冻结。',
      submitLabel: '保存修改',
      submitAside: '保存后返回活动详情。',
    };
  }
  if (options.editingId) {
    return {
      heroMark: 'EDIT',
      heroTitle: '微调计划',
      heroSub: '把节奏调到刚好，再继续出发。',
      submitLabel: '保存修改',
      submitAside: '保存后返回活动详情。',
    };
  }
  if (options.groupId) {
    return {
      heroMark: 'CREATE',
      heroTitle: '创建活动',
      heroSub: '为圈子定下一件要一起完成的事。',
      submitLabel: '保存草稿',
      submitAside: '先保存为草稿，确认规则后再发布。',
    };
  }
  return {
    heroMark: 'CREATE',
    heroTitle: '定下节奏',
    heroSub: '先写下名字，再按自己的节奏完善规则。',
    submitLabel: '保存草稿',
    submitAside: '先保存为草稿，确认规则后再发布。',
  };
}

function displayDate(value: string): string {
  return value ? value.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$1年$2月$3日') : '';
}

function calendarDays(year: number, month: number) {
  const offset = new Date(year, month - 1, 1).getDay();
  const count = new Date(year, month, 0).getDate();
  return Array.from({ length: offset + count }, (_, index) => {
    const day = index - offset + 1;
    return { key: index, day: day > 0 ? String(day) : '', date: day > 0 ? `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` : '' };
  });
}

Page({
  confirmedActivity: null as { id: string; version: number; remindersPending: boolean } | null,
  /** 本页新上传的概述图 sessionId，已落库的旧图没有该项 */
  overviewSessionByFileId: {} as Record<string, string>,

  data: {
    editingId: '',
    groupId: '',
    planId: '',
    planOptions: [] as Array<{ id: string; name: string }>,
    planIndex: 0,
    showPlanPicker: false,
    draftPlanIndex: 0,
    targetEnabled: true,
    computedDays: 1,
    publishedLocked: false,
    showEndEntry: false,
    showEndAction: false,
    ending: false,
    ruleVersionHint: '',
    activityStatus: '',
    loading: false,
    editReady: false,
    heroMark: 'CREATE',
    heroTitle: '定下节奏',
    heroSub: '先写下名字，再按自己的节奏完善规则。',
    submitLabel: '保存草稿',
    submitAside: '先保存为草稿，确认规则后再发布。',
    typeOptions: [
      { value: '0', label: '打卡' },
    ],
    typeIndex: 0,
    title: '',
    description: '',
    detailsExpanded: true,
    rulesExpanded: true,
    startDate: '',
    startDateDisplay: '',
    startTime: '',
    endDate: '',
    endDateDisplay: '',
    endTime: '',
    showCalendar: false,
    calendarTarget: 'start' as 'start' | 'end',
    calendarTitle: '选择开始日期',
    calendarYear: 2026,
    calendarMonth: 1,
    calendarDays: [] as ReturnType<typeof calendarDays>,
    weekdays: ['日', '一', '二', '三', '四', '五', '六'],
    draftDate: '',
    dailyStartTime: '',
    dailyEndTime: '',
    dailyStartDisplay: '',
    dailyEndDisplay: '',
    limitLabels: Array.from({ length: 10 }, (_, i) => String(i + 1)),
    limitIndex: 0,
    limitText: '1',
    showLimitPicker: false,
    draftLimitValue: [0] as number[],
    imageEnabled: false,
    fileEnabled: false,
    audioEnabled: false,
    audioMinSeconds: '3',
    audioMaxSeconds: '600',
    locationRequired: false,
    allowViewOthers: true,
    /** M16：群组活动默认开；个人活动不展示 */
    openToMembers: true,
    interactionEnabled: true,
    interactionLabel: '打卡互动',
    interactionHelp: '',
    systemPushEnabled: true,
    incompleteReminderEnabled: true,
    reminderTriggerHint: reminderCopy.triggerDefault as string,
    incompleteLabel: reminderCopy.incompleteLabel as string,
    incompleteHelp: reminderCopy.incompleteHelp as string,
    systemPushLabel: reminderCopy.systemPushLabel as string,
    systemPushHelp: reminderCopy.systemPushHelp as string,
    coverFileId: '' as string | null,
    coverPreview: COVER_PLACEHOLDER,
    coverLocalPath: '',
    coverSizeBytes: 0,
    coverSizeLabel: '',
    clearCover: false,
    overviewFileIds: [] as string[],
    overviewPreviewPaths: [] as string[],
    overviewSizeLabels: [] as string[],
    overviewUploading: false,
    submitting: false,
    error: '',
    successNotice: '',
    showPicker: false,
    pickerTitle: '',
    pickerMode: 'time' as PickerMode,
    pickerValue: [0, 0] as number[],
    timeOnlyRange: TIME_ONLY_RANGE as TimeRange,
  },
  pendingKey: '',
  existingRules: null as ActivityRules | null,
  loadedWindow: null as { startDate: string; endDate: string; days: number; timezone: string } | null,
  pickerTarget: '' as PickerTarget | '',
  draftPickerValue: [0, 0] as number[],
  draftLimitIndex: 0,

  onLoad(options: { id?: string; groupId?: string; planId?: string; showEnd?: string }) {
    if (options.groupId) this.setData({ groupId: options.groupId });
    if (options.planId) this.setData({ planId: options.planId });
    if (options.showEnd === '1' || options.showEnd === 'true') {
      this.setData({ showEndEntry: true });
    }
    const now = nowParts();
    const dailyStart = '09:00';
    const dailyEnd = '18:00';
    const hero = buildHeroCopy({
      editingId: options.id || '',
      groupId: options.groupId || '',
      publishedLocked: false,
    });
    this.setData({
      startDate: now.date,
      startDateDisplay: displayDate(now.date),
      startTime: now.time,
      endDate: now.date,
      endDateDisplay: displayDate(now.date),
      endTime: dailyEnd,
      computedDays: 1,
      dailyStartTime: dailyStart,
      dailyEndTime: dailyEnd,
      dailyStartDisplay: displayTime(dailyStart),
      dailyEndDisplay: displayTime(dailyEnd),
      ...hero,
    });
    if (options.groupId && !options.id) void this.loadPlanOptions(options.groupId, options.planId);
    if (!options.id) return;
    this.setData({ editingId: options.id, loading: true, ...buildHeroCopy({
      editingId: options.id,
      groupId: options.groupId || this.data.groupId,
      publishedLocked: false,
    }) });
    void this.loadActivity(options.id);
  },

  async loadPlanOptions(groupId: string, preferredPlanId?: string) {
    try {
      const result = await planService.list(groupId, 1, 50);
      const usable = result.items.filter((p) => p.status === 'DRAFT' || p.status === 'PUBLISHED');
      const planOptions = usable.map((p: Plan) => ({ id: p.id, name: p.name }));
      let planIndex = 0;
      if (preferredPlanId) {
        const idx = planOptions.findIndex((p) => p.id === preferredPlanId);
        planIndex = idx >= 0 ? idx : 0;
      }
      this.setData({
        planOptions,
        planIndex,
        planId: planOptions[planIndex]?.id || '',
      });
    } catch {
      this.setData({
        planOptions: [],
        planIndex: 0,
        planId: '',
      });
    }
  },

  openPlanPicker() {
    this.setData({ showPlanPicker: true, draftPlanIndex: this.data.planIndex });
  },

  cancelPlanPicker() {
    this.setData({ showPlanPicker: false });
  },

  selectPlan(event: WechatMiniprogram.TouchEvent) {
    const draftPlanIndex = Number(event.currentTarget.dataset.index);
    if (this.data.planOptions[draftPlanIndex]) this.setData({ draftPlanIndex });
  },

  confirmPlanPicker() {
    const planIndex = this.data.draftPlanIndex;
    const planId = this.data.planOptions[planIndex]?.id || '';
    this.markDirty();
    this.setData({ planIndex, planId, showPlanPicker: false });
  },

  syncComputedDays(startDate?: string, endDate?: string) {
    const from = startDate || this.data.startDate;
    const to = endDate || this.data.endDate;
    const computedDays = inclusiveDayCount(from, to);
    this.setData({ computedDays });
    return computedDays;
  },

  /** @deprecated 兼容页面单测旧名；请用 loadActivity */
  async loadDraft(id: string) {
    return this.loadActivity(id);
  },

  async loadActivity(id: string) {
    this.loadedWindow = null;
    this.setData({ loading: true, error: '', editReady: false });
    try {
      const activity = await activityService.get(id);
      const editable =
        activity.capabilities.canManage &&
        (activity.status === 'DRAFT' || activity.status === 'PUBLISHED') &&
        Boolean(activity.rules);
      if (!editable) {
        this.setData({
          error:
            activity.status === 'ENDED' || activity.status === 'ARCHIVED'
              ? '已结束或归档的活动不可编辑'
              : '当前活动不可编辑',
        });
        return;
      }
      const overviewMedia = await Promise.all((activity.overviewMediaFileIds || []).map(async (fileId) => {
        const [preview, metadata] = await Promise.all([
          resolvePreviewUrl(fileId),
          fileService.metadata(fileId).catch(() => null),
        ]);
        return { preview, sizeLabel: metadata ? formatBytes(metadata.sizeBytes) : '大小暂不可用' };
      }));
      const publishedLocked = activity.status === 'PUBLISHED';
      const canEnd = allowedTransitions(activity).includes('end');
      const showEndAction = Boolean(this.data.showEndEntry && publishedLocked && canEnd);
      const rules = activity.rules!;
      this.existingRules = rules;
      const timezone = activity.timezone || DEFAULT_TIMEZONE;
      const start = fromIso(activity.startAt, timezone);
      const end = fromIso(activity.endAt, timezone);
      const lastDay = fromIso(activity.endAt, timezone, true);
      const customDates = rules.customDates || [];
      const startDate = start.date || customDates[0] || fromIso(new Date().toISOString(), timezone).date;
      const endDate = lastDay.date || customDates[customDates.length - 1] || startDate;
      const dailyStart = rules.dailyStartTime || start.time || '09:00';
      const dailyEnd = rules.dailyEndTime || end.time || '18:00';
      const computedDays = activity.targetCheckinDays != null && !validateTargetCheckinDays(activity.targetCheckinDays)
        ? activity.targetCheckinDays : inclusiveDayCount(startDate, endDate) || 1;

      const hero = buildHeroCopy({
        editingId: id,
        groupId: activity.groupId || this.data.groupId,
        publishedLocked,
      });
      this.setData({
        editReady: true,
        publishedLocked,
        showEndAction,
        ...hero,
        activityStatus: activity.status,
        ruleVersionHint: formatRuleVersionHint(activity.ruleVersion, activity.ruleEffectiveAt),
        groupId: activity.groupId || this.data.groupId,
        planId: activity.planId || '',
        targetEnabled: true,
        computedDays,
        typeIndex: activity.type === 'CHECKIN' ? 0 : 1,
        title: activity.title,
        description: activity.description || '',
        startDate,
        startDateDisplay: displayDate(startDate),
        startTime: start.time || dailyStart,
        endDate,
        endDateDisplay: displayDate(endDate),
        endTime: end.time || dailyEnd,
        dailyStartTime: dailyStart,
        dailyEndTime: dailyEnd,
        dailyStartDisplay: displayTime(dailyStart),
        dailyEndDisplay: displayTime(dailyEnd),
        limitIndex: Math.max(0, Math.min(9, (rules.dailySubmissionLimit || 1) - 1)),
        limitText: String(Math.max(1, Math.min(10, rules.dailySubmissionLimit || 1))),
        imageEnabled: rules.contentRule.image.enabled,
        fileEnabled: rules.contentRule.file.enabled,
        audioEnabled: Boolean(rules.contentRule.audio?.enabled),
        audioMinSeconds: '3',
        audioMaxSeconds: '600',
        locationRequired: Boolean(
          rules.contentRule.location?.enabled && rules.contentRule.location?.required,
        ),
        openToMembers: activity.groupId
          ? activity.openToMembers !== false
          : true,
        interactionEnabled: activity.interactionEnabled !== false,
        // 打卡互动开启时同步互看
        allowViewOthers:
          activity.type === 'CHECKIN'
            ? activity.interactionEnabled !== false
            : rules.allowViewOthers,
        reminderTriggerHint: reminderTriggerHint(rules),
        coverFileId: activity.coverFileId || null,
        coverPreview: await resolvePreviewUrl(activity.coverFileId),
        coverLocalPath: '',
        coverSizeBytes: 0,
        coverSizeLabel: '',
        clearCover: false,
        overviewFileIds: activity.overviewMediaFileIds || [],
        overviewPreviewPaths: overviewMedia.map((file) => file.preview),
        overviewSizeLabels: overviewMedia.map((file) => file.sizeLabel),
      });
      this.loadedWindow = { startDate, endDate, days: computedDays, timezone };
      this.overviewSessionByFileId = {};
      if (activity.type === 'CHECKIN') {
        try {
          const settings = await reminderService.getActivitySettings(activity.id);
          this.setData({
            systemPushEnabled: Boolean(settings.systemPushEnabled),
            incompleteReminderEnabled: Boolean(settings.incompleteReminderEnabled),
          });
        } catch {
          const defaults = defaultReminderSettings();
          this.setData(defaults);
        }
      }
    } catch (failure) {
      this.setData({ error: failure instanceof AppError ? failure.message : '活动加载失败，请重试' });
    } finally {
      this.setData({ loading: false });
    }
  },

  previewCover() {
    if (!this.data.coverLocalPath && !this.data.coverFileId) { this.chooseCover(); return; }
    const current = this.data.coverPreview;
    if (current && current !== COVER_PLACEHOLDER) wx.previewImage({ current, urls: [current] });
  },

  previewOverviewImage(event: WechatMiniprogram.TouchEvent) {
    const current = this.data.overviewPreviewPaths[Number(event.currentTarget.dataset.index)];
    const urls = this.data.overviewPreviewPaths.filter(Boolean);
    if (current && urls.length) wx.previewImage({ current, urls });
  },

  chooseCover() {
    if (this.data.submitting || this.data.overviewUploading) return;
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      success: (result) => {
        const file = result.tempFiles[0];
        if (!file) return;
        this.markDirty();
        this.setData({
          coverLocalPath: file.tempFilePath,
          coverPreview: file.tempFilePath,
          coverSizeBytes: file.size || 0,
          coverSizeLabel: formatBytes(file.size || 0),
          clearCover: false,
          error: '',
        });
      },
    });
  },

  clearCover() {
    if (this.data.submitting) return;
    this.markDirty();
    this.setData({
      coverLocalPath: '',
      coverFileId: null,
      coverPreview: COVER_PLACEHOLDER,
      coverSizeBytes: 0,
      coverSizeLabel: '',
      clearCover: true,
    });
  },

  async cancelOverviewSessions(sessionIds: string[]) {
    await Promise.all(
      sessionIds.map(async (sessionId) => {
        const id = String(sessionId || '');
        if (!id) return;
        try {
          await uploadService.cancel(id);
        } catch {
          // best-effort
        }
      }),
    );
  },

  async addOverviewImages() {
    if (this.data.submitting || this.data.overviewUploading) return;
    const remain = OVERVIEW_MEDIA_MAX.image - this.data.overviewFileIds.length;
    if (remain <= 0) {
      this.setData({ error: `概述图片最多 ${OVERVIEW_MEDIA_MAX.image} 张` });
      return;
    }
    wx.chooseMedia({
      count: Math.min(remain, 9),
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      success: async (result) => {
        this.setData({ overviewUploading: true, error: '' });
        try {
          const ids = [...this.data.overviewFileIds];
          const previewPaths = this.data.overviewFileIds.map((_, index) => this.data.overviewPreviewPaths[index] || '');
          const sizeLabels = this.data.overviewFileIds.map((_, index) => this.data.overviewSizeLabels[index] || '大小暂不可用');
          const sessions = { ...this.overviewSessionByFileId };
          const failures: string[] = [];
          for (const file of result.tempFiles || []) {
            if (ids.length >= OVERVIEW_MEDIA_MAX.image) break;
            try {
            let nameHint = file.tempFilePath.split('/').pop() || '';
            if (!/\.(jpe?g|png|webp)$/i.test(nameHint)) {
              const info = await new Promise<WechatMiniprogram.GetImageInfoSuccessCallbackResult>((resolve, reject) => {
                wx.getImageInfo({ src: file.tempFilePath, success: resolve, fail: reject });
              });
              const extension = info.type === 'jpeg' ? 'jpg' : info.type;
              nameHint = `overview-${Date.now()}-${ids.length}.${extension}`;
            }
            const uploaded = await uploadOverviewMedia({
              path: file.tempFilePath,
              sizeBytes: file.size || 1,
              nameHint,
            });
            ids.push(uploaded.fileId);
            previewPaths.push(file.tempFilePath);
            sizeLabels.push(formatBytes(file.size || 0));
            this.setData({ overviewFileIds: [...ids], overviewPreviewPaths: [...previewPaths], overviewSizeLabels: [...sizeLabels] });
            if (uploaded.sessionId) sessions[uploaded.fileId] = uploaded.sessionId;
            this.overviewSessionByFileId = { ...sessions };
            this.markDirty();
            } catch (error) {
              failures.push(error instanceof Error ? error.message : '请检查网络后重试');
            }
          }
          this.overviewSessionByFileId = sessions;
          this.markDirty();
          this.setData({ overviewFileIds: ids, error: failures.length ? `${failures.length} 张图片上传失败：${failures[0]}，可重新添加` : '' });
        } catch (error) {
          this.setData({
            error: error instanceof AppError ? error.message : '概述图片上传失败',
          });
        } finally {
          this.setData({ overviewUploading: false });
        }
      },
    });
  },

  removeOverviewImage(event: WechatMiniprogram.TouchEvent) {
    if (this.data.submitting || this.data.overviewUploading) return;
    const index = Number(event.currentTarget.dataset.index);
    const fileId = this.data.overviewFileIds[index];
    if (!fileId) return;
    const sessionId = this.overviewSessionByFileId[fileId];
    delete this.overviewSessionByFileId[fileId];
    this.setData({ overviewFileIds: this.data.overviewFileIds.filter((_, i) => i !== index), overviewPreviewPaths: this.data.overviewFileIds.map((_, i) => this.data.overviewPreviewPaths[i] || '').filter((_, i) => i !== index), overviewSizeLabels: this.data.overviewFileIds.map((_, i) => this.data.overviewSizeLabels[i] || '大小暂不可用').filter((_, i) => i !== index) });
    this.markDirty();
    if (sessionId) void this.cancelOverviewSessions([sessionId]);
  },

  clearOverview() {
    if (this.data.submitting || this.data.overviewUploading) return;
    const sessionIds = Object.values(this.overviewSessionByFileId);
    this.overviewSessionByFileId = {};
    this.markDirty();
    this.setData({ overviewFileIds: [], overviewPreviewPaths: [], overviewSizeLabels: [] });
    void this.cancelOverviewSessions(sessionIds);
  },

  retryLoad() {
    if (this.data.editingId) void this.loadActivity(this.data.editingId);
  },

  openActivityBooks() {
    if (!this.data.editingId || this.data.typeIndex !== 0) return;
    wx.navigateTo({
      url: `${ROUTES.activityBooks}?activityId=${encodeURIComponent(this.data.editingId)}`,
    });
  },

  markDirty() {
    this.pendingKey = '';
    if (this.confirmedActivity) {
      this.setData({ editingId: this.confirmedActivity.id, editReady: true,
        successNotice: '', submitLabel: '保存修改' });
      this.confirmedActivity = null;
    }
  },

  noop() {},

  typeRadioChange(event: WechatMiniprogram.RadioGroupChange) {
    this.setData({ typeIndex: Number(event.detail.value) });
    this.markDirty();
  },

  typeTap(event: WechatMiniprogram.TouchEvent) {
    if (this.data.editingId) return;
    const value = Number(event.currentTarget.dataset.value);
    if (Number.isNaN(value) || value === this.data.typeIndex) return;
    this.setData({ typeIndex: value });
    this.markDirty();
  },

  titleInput(event: WechatMiniprogram.Input) {
    this.setData({ title: event.detail.value });
    this.markDirty();
  },

  descriptionInput(event: WechatMiniprogram.TextareaInput) {
    this.setData({ description: event.detail.value });
    this.markDirty();
  },

  openPicker(target: PickerTarget, mode: PickerMode, title: string, value: number[]) {
    this.pickerTarget = target;
    this.draftPickerValue = value.slice();
    this.setData({
      showPicker: true,
      pickerTitle: title,
      pickerMode: mode,
      pickerValue: value.slice(),
    });
  },

  openStartDate() {
    this.openDateCalendar('start', this.data.startDate);
  },

  openEndDate() {
    this.openDateCalendar('end', this.data.endDate || this.data.startDate);
  },

  openDateCalendar(calendarTarget: 'start' | 'end', seed: string) {
    if (this.data.publishedLocked) return;
    const draftDate = seed || formatDate(new Date());
    const [calendarYear, calendarMonth] = draftDate.split('-').map(Number);
    this.setData({
      showCalendar: true,
      calendarTarget,
      calendarTitle: calendarTarget === 'start' ? '选择开始日期' : '选择结束日期',
      draftDate,
      calendarYear,
      calendarMonth,
      calendarDays: calendarDays(calendarYear, calendarMonth),
    });
  },

  closeCalendar() {
    if (this.data.publishedLocked) {
      this.setData({ showCalendar: false });
      return;
    }
    const date = this.data.draftDate;
    if (!date) {
      this.setData({ showCalendar: false });
      return;
    }
    if (this.data.calendarTarget === 'start') {
      const endDate = this.data.endDate && this.data.endDate < date ? date : this.data.endDate || date;
      this.setData({
        startDate: date,
        startDateDisplay: displayDate(date),
        endDate,
        endDateDisplay: displayDate(endDate),
        computedDays: inclusiveDayCount(date, endDate),
        showCalendar: false,
        error: '',
      });
    } else {
      const startDate = this.data.startDate || date;
      const endDate = date < startDate ? startDate : date;
      this.setData({
        endDate,
        endDateDisplay: displayDate(endDate),
        computedDays: inclusiveDayCount(startDate, endDate),
        showCalendar: false,
        error: '',
      });
    }
    this.markDirty();
  },
  changeMonth(event: WechatMiniprogram.TouchEvent) {
    const date = new Date(this.data.calendarYear, this.data.calendarMonth - 1 + Number(event.currentTarget.dataset.step), 1);
    const calendarYear = date.getFullYear();
    const calendarMonth = date.getMonth() + 1;
    this.setData({ calendarYear, calendarMonth, calendarDays: calendarDays(calendarYear, calendarMonth) });
  },
  selectDate(event: WechatMiniprogram.TouchEvent) {
    const draftDate = String(event.currentTarget.dataset.date || '');
    if (draftDate) this.setData({ draftDate });
  },

  openDailyStart() {
    const seed = this.data.dailyStartTime || '09:00';
    this.openPicker('dailyStart', 'time', '选择开始时段', timeValueFromString(TIME_ONLY_RANGE, seed));
  },

  openDailyEnd() {
    const seed = this.data.dailyEndTime || this.data.dailyStartTime || '18:00';
    this.openPicker('dailyEnd', 'time', '选择结束时段', timeValueFromString(TIME_ONLY_RANGE, seed));
  },

  onPickerChange(event: WechatMiniprogram.PickerViewChange) {
    const value = (event.detail.value || []).map((item) => Number(item));
    this.draftPickerValue = value;
    this.setData({ pickerValue: value });
  },

  cancelPicker() {
    this.pickerTarget = '';
    this.setData({ showPicker: false });
  },

  confirmPicker() {
    const target = this.pickerTarget;
    const value = this.draftPickerValue.slice();
    if (!target) {
      this.cancelPicker();
      return;
    }

    if (target === 'dailyStart') {
      const time = timeStringFromValue(TIME_ONLY_RANGE, value as TimeValue);
      const patch: Record<string, string> = {
        dailyStartTime: time,
        dailyStartDisplay: formatTimeDisplay(TIME_ONLY_RANGE, value as TimeValue),
      };
      if (this.data.dailyEndTime) {
        const endValue = timeValueFromString(TIME_ONLY_RANGE, this.data.dailyEndTime);
        const fixed = validateEndTimeOnly(value as TimeValue, endValue);
        patch.dailyEndTime = timeStringFromValue(TIME_ONLY_RANGE, fixed);
        patch.dailyEndDisplay = formatTimeDisplay(TIME_ONLY_RANGE, fixed);
      }
      this.setData(patch);
    } else if (target === 'dailyEnd') {
      const startValue = timeValueFromString(TIME_ONLY_RANGE, this.data.dailyStartTime || '00:00');
      const fixed = this.data.dailyStartTime
        ? validateEndTimeOnly(startValue, value as TimeValue)
        : (value as TimeValue);
      this.setData({
        dailyEndTime: timeStringFromValue(TIME_ONLY_RANGE, fixed),
        dailyEndDisplay: formatTimeDisplay(TIME_ONLY_RANGE, fixed),
      });
    }

    this.pickerTarget = '';
    this.setData({ showPicker: false });
    this.markDirty();
  },

  openLimitPicker() {
    const limitIndex = Math.max(0, Math.min(9, this.data.limitIndex));
    this.draftLimitIndex = limitIndex;
    this.setData({
      showLimitPicker: true,
      draftLimitValue: [limitIndex],
    });
  },

  onLimitPickerChange(event: WechatMiniprogram.PickerViewChange) {
    const index = Number((event.detail.value || [])[0] || 0);
    this.draftLimitIndex = Math.max(0, Math.min(9, index));
    this.setData({ draftLimitValue: [this.draftLimitIndex] });
  },

  cancelLimitPicker() {
    this.setData({ showLimitPicker: false });
  },

  confirmLimitPicker() {
    const limitIndex = this.draftLimitIndex;
    this.markDirty();
    this.setData({
      showLimitPicker: false,
      limitIndex,
      limitText: String(limitIndex + 1),
    });
  },

  contentTypesChange(event: WechatMiniprogram.CheckboxGroupChange) {
    const values = event.detail.value || [];
    this.setData({
      imageEnabled: values.indexOf('image') >= 0,
      fileEnabled: values.indexOf('file') >= 0,
      audioEnabled: values.indexOf('audio') >= 0,
    });
    this.markDirty();
  },

  toggleContentFlag(event: WechatMiniprogram.TouchEvent) {
    const key = event.currentTarget.dataset.key as
      | 'imageEnabled'
      | 'fileEnabled'
      | 'audioEnabled';
    if (!key) return;
    this.setData({ [key]: !this.data[key] });
    this.markDirty();
  },

  participationChange(event: WechatMiniprogram.CheckboxGroupChange) {
    const values = event.detail.value || [];
    const scope = String((event.currentTarget as WechatMiniprogram.Target).dataset?.scope || 'create');
    const interactionEnabled =
      this.data.typeIndex === 0
        ? values.indexOf('interactionEnabled') >= 0
        : this.data.interactionEnabled;
    const patch: Record<string, boolean> = {
      openToMembers: this.data.groupId
        ? values.indexOf('openToMembers') >= 0
        : this.data.openToMembers,
      interactionEnabled,
    };
    // 勾选「打卡互动」时同步开启互看；取消互动时一并关闭互看
    if (scope !== 'published') {
      patch.allowViewOthers = interactionEnabled;
    }
    this.setData(patch);
    this.markDirty();
  },

  locationRequiredChange(event: WechatMiniprogram.CheckboxGroupChange) {
    const values = event.detail.value || [];
    this.setData({ locationRequired: values.indexOf('location') >= 0 });
    this.markDirty();
  },

  locationRequiredSwitch(event: WechatMiniprogram.SwitchChange) {
    this.setData({ locationRequired: Boolean(event.detail.value) });
    this.markDirty();
  },

  toggle(event: WechatMiniprogram.SwitchChange) {
    const field = event.currentTarget.dataset.field as
      | 'openToMembers'
      | 'interactionEnabled'
      | 'allowViewOthers'
      | 'systemPushEnabled'
      | 'incompleteReminderEnabled';
    this.setData({ [field]: event.detail.value });
    this.markDirty();
  },

  async saveReminderSettings(activityId: string) {
    if (this.data.typeIndex !== 0) return;
    try {
      // 产品默认开启提醒；创建页已隐藏开关，保存时强制写入开启态
      const defaults = defaultReminderSettings();
      await reminderService.updateActivitySettings(activityId, defaults);
    } catch (failure) {
      throw new AppError(mapReminderError(failure), 'VALIDATION_FAILED');
    }
  },

  buildFrequencyRules(rules: ActivityRules) {
    delete rules.weekdays;
    delete rules.monthDays;
    delete rules.customDates;
    // 起止日期区间按每日可打卡
    rules.frequencyType = 'DAILY';
  },

  resolveTargetCheckinDays(_type: 'CHECKIN'): { value: number | null; error: string } {
    const value = inclusiveDayCount(this.data.startDate, this.data.endDate);
    if (!value) return { value: null, error: '请选择活动开始与结束日期' };
    const error = validateTargetCheckinDays(value);
    return { value: error ? null : value, error };
  },

  confirmEndActivity() {
    if (!this.data.showEndAction || this.data.ending || this.data.submitting) return;
    showModal({
      title: '结束活动',
      content: '结束后不能继续提交，确认结束？',
      confirmText: '结束',
      confirmColor: '#e53935',
      success: ({ confirm }) => {
        if (confirm) void this.endActivity();
      },
    });
  },

  async endActivity() {
    if (!this.data.showEndAction || !this.data.editingId || this.data.ending) return;
    this.setData({ ending: true, error: '' });
    try {
      await activityService.transition(this.data.editingId, 'end');
      showToast({ title: '活动已结束', icon: 'none' });
      setTimeout(() => {
        wx.navigateBack({ delta: 1 });
      }, 400);
    } catch (error) {
      this.setData({
        error: error instanceof AppError ? error.message : '结束失败，请重试',
      });
    } finally {
      this.setData({ ending: false });
    }
  },

  async submit() {
    if (this.data.submitting || this.data.loading || (this.data.editingId && !this.data.editReady)) return;
    if (this.confirmedActivity) {
      this.setData({ submitting: true });
      try { await this.finishActivitySave(); } finally { this.setData({ submitting: false }); }
      return;
    }
    const version = authStore.getSessionVersion();

    const type = 'CHECKIN' as const;
    if (!this.data.editingId && this.data.groupId && type === 'CHECKIN' && !this.data.planId) {
      this.setData({ error: '请先创建或选择计划，再创建计划内活动' });
      return;
    }
    const saved = this.loadedWindow;
    const datesChanged = !saved || this.data.startDate !== saved.startDate || this.data.endDate !== saved.endDate;
    const targetChanged = !this.data.publishedLocked && (!this.data.editingId ||
      (datesChanged && inclusiveDayCount(this.data.startDate, this.data.endDate) !== saved?.days));
    // Unchanged/hidden dates must not participate in update validation or payloads.
    const target = targetChanged ? this.resolveTargetCheckinDays(type) : { value: 1, error: '' };
    if (target.error) {
      this.setData({ error: target.error });
      return;
    }

    // 已发布页不展示日期编辑：仅提交资料，禁止回写隐藏期限。
    if (this.data.editingId && this.data.publishedLocked) {
      const publishedInput: PublishedActivityUpdateInput = {
        title: this.data.title.trim(),
        description: this.data.description.trim(),
        overviewMediaFileIds: this.data.overviewFileIds,
      };
      if (this.data.groupId) publishedInput.openToMembers = Boolean(this.data.openToMembers);
      if (type === 'CHECKIN') publishedInput.interactionEnabled = Boolean(this.data.interactionEnabled);
      if (Array.from(publishedInput.title).length < 2 || Array.from(publishedInput.title).length > 100) {
        this.setData({ error: '活动名称需为 2–100 个字' });
        return;
      }
      this.setData({ submitting: true, error: '' });
      try {
        if (this.data.coverLocalPath) {
          const uploaded = await uploadProfileImage({
            path: this.data.coverLocalPath,
            sizeBytes: this.data.coverSizeBytes || 1,
            nameHint: this.data.coverLocalPath.split('/').pop(),
            scene: 'cover',
          });
          publishedInput.coverFileId = uploaded.fileId;
        } else if (this.data.clearCover) {
          publishedInput.coverFileId = null;
        } else if (this.data.coverFileId) {
          publishedInput.coverFileId = this.data.coverFileId;
        }
        await activityService.update(this.data.editingId, publishedInput);
        if (!authStore.isCurrentSession(version)) return;
        await this.confirmActivitySave(this.data.editingId, version);
      } catch (failure) {
        if (this.confirmedActivity) {
          tryAfterSuccess(() => this.setData({ successNotice: '活动已保存，页面更新未完成，请查看活动详情', error: '' }));
          return;
        }
        this.setData({ error: failure instanceof AppError ? failure.message : '保存失败，请重试' });
      } finally {
        this.setData({ submitting: false });
      }
      return;
    }

    const rules = this.existingRules
      ? (JSON.parse(JSON.stringify(this.existingRules)) as ActivityRules)
      : defaultRules(type);

    this.buildFrequencyRules(rules);
    // 每日几点到几点已隐藏：不写入、不提交 dailyStartTime/dailyEndTime
    delete rules.dailyStartTime;
    delete rules.dailyEndTime;
    // 打卡互动与互看绑定：勾选互动即开启互看
    rules.allowViewOthers = type === 'CHECKIN' ? Boolean(this.data.interactionEnabled) : this.data.allowViewOthers;

    if (type === 'CHECKIN') {
      rules.dailySubmissionLimit = this.data.limitIndex + 1;
      rules.contentRule.text.enabled = true;
      rules.contentRule.image.enabled = this.data.imageEnabled;
      rules.contentRule.file.enabled = this.data.fileEnabled;
      if (this.data.audioEnabled) {
        rules.contentRule.audio = {
          ...DEFAULT_READING_AUDIO,
          enabled: true,
          required: false,
          minDurationMs: 3000,
          maxDurationMs: 600_000,
        };
      } else {
        rules.contentRule.audio = {
          enabled: false,
          required: false,
          maxCount: 1,
          minDurationMs: DEFAULT_READING_AUDIO.minDurationMs,
          maxDurationMs: DEFAULT_READING_AUDIO.maxDurationMs,
        };
      }
      // 本项目不需要上传位置信息，创建/编辑活动时始终关闭
      rules.contentRule.location = { enabled: false, required: false, maxCount: 1 };
      rules.contentRule.minimumContentTypes = 1;
    } else {
      rules.dailySubmissionLimit = 1;
      rules.contentRule.text.enabled = false;
      rules.contentRule.image.enabled = false;
      rules.contentRule.file.enabled = false;
      rules.contentRule.audio = { enabled: false, required: false, maxCount: 1 };
      rules.contentRule.location = { enabled: false, required: false, maxCount: 1 };
      rules.contentRule.minimumContentTypes = 0;
    }

    if (!this.data.startDate || !this.data.endDate) {
      this.setData({ error: '请选择活动开始与结束日期' });
      return;
    }
    if (this.data.endDate < this.data.startDate) {
      this.setData({ error: '结束日期不能早于开始日期' });
      return;
    }

    // days-only：只传活动天数与内容规则；不传 startAt/endAt/每日时段
    if (target.value == null) {
      this.setData({ error: target.error || '请设置活动天数' });
      return;
    }
    const input: CreateActivityInput = {
      type,
      title: this.data.title.trim(),
      description: this.data.description.trim(),
      timezone: this.loadedWindow?.timezone || DEFAULT_TIMEZONE,
      rules: toWritableRules(rules),
      overviewMediaFileIds: this.data.overviewFileIds,
      targetCheckinDays: target.value,
    };
    if (this.data.groupId && !this.data.editingId) input.groupId = this.data.groupId;
    if (this.data.groupId) input.openToMembers = Boolean(this.data.openToMembers);
    if (type === 'CHECKIN') input.interactionEnabled = Boolean(this.data.interactionEnabled);
    if (!this.data.editingId && this.data.groupId && this.data.planId && type === 'CHECKIN') {
      input.planId = this.data.planId;
    }

    const error = validateActivity(input);
    if (error) {
      this.setData({ error });
      return;
    }

    this.setData({ submitting: true, error: '' });
    try {
      if (this.data.coverLocalPath) {
        const uploaded = await uploadProfileImage({
          path: this.data.coverLocalPath,
          sizeBytes: this.data.coverSizeBytes || 1,
          nameHint: this.data.coverLocalPath.split('/').pop(),
          scene: 'cover',
        });
        input.coverFileId = uploaded.fileId;
      } else if (this.data.clearCover) {
        input.coverFileId = null;
      } else if (this.data.coverFileId) {
        input.coverFileId = this.data.coverFileId;
      }

      let result;
      if (this.data.editingId) {
        const { type: _type, groupId: _groupId, planId: _planId, timezone: _timezone, targetCheckinDays: _target, ...update } = input;
        void _type;
        void _groupId;
        void _planId;
        void _timezone;
        void _target;
        result = await activityService.update(this.data.editingId,
          targetChanged ? { ...update, targetCheckinDays: target.value } : update);
      } else {
        if (!this.pendingKey) this.pendingKey = await newIdempotencyKey();
        result = await activityService.create(input, this.pendingKey);
      }
      if (!authStore.isCurrentSession(version)) return;
      await this.confirmActivitySave(result.id, version);
    } catch (failure) {
      if (this.confirmedActivity) {
        tryAfterSuccess(() => this.setData({ successNotice: '活动已保存，页面更新未完成，请查看活动详情', error: '' }));
        return;
      }
      this.setData({ error: failure instanceof AppError ? failure.message : '保存失败，请重试' });
    } finally {
      this.setData({ submitting: false });
    }
  },

  async confirmActivitySave(id: string, version: number) {
    this.confirmedActivity = { id, version, remindersPending: true };
    this.pendingKey = '';
    // These sessions now belong to the saved activity; unload must never cancel them.
    this.overviewSessionByFileId = {};
    tryAfterSuccess(() => this.setData({ editingId: id, editReady: true, error: '',
      successNotice: '活动已保存', submitLabel: '查看已保存活动' }));
    await this.finishActivitySave();
  },

  async finishActivitySave() {
    const saved = this.confirmedActivity;
    if (!saved) return;
    const current = () => this.confirmedActivity === saved && authStore.isCurrentSession(saved.version);
    if (!current()) return;
    const warnings = await runPostSuccess(saved.remindersPending ? [{ label: '提醒设置', run: async () => {
      await this.saveReminderSettings(saved.id);
      saved.remindersPending = false;
    } }] : [], current);
    if (!current()) return;
    const notice = warnings.length ? '活动已保存，提醒设置未完成，可再次点击重试提醒或在详情中设置' : '活动已保存';
    tryAfterSuccess(() => this.setData({ successNotice: notice, error: '' }));
    if (warnings.length) return;
    navigateAfterSuccess(fail => {
      wx.redirectTo({ url: `${ROUTES.activityDetail}?id=${encodeURIComponent(saved.id)}`, fail });
    }, () => this.setData({ successNotice: `${notice}；页面跳转未完成，可再次点击打开活动` }), current);
  },

  onUnload() {
    const sessionIds = Object.values(this.overviewSessionByFileId || {});
    this.overviewSessionByFileId = {};
    if (sessionIds.length) void this.cancelOverviewSessions(sessionIds);
  },
});
