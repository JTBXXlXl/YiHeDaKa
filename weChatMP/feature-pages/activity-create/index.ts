import {
  activityService,
  ActivityRules,
  CreateActivityInput,
  DEFAULT_READING_AUDIO,
  FrequencyType,
  OVERVIEW_MEDIA_MAX,
  defaultRules,
  formatRuleVersionHint,
  validateActivity,
  validateTargetCheckinDays,
  validateTargetFitsSchedule,
  interactionCopy,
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
  harvestSubscribeQuota,
  mapReminderError,
  reminderCopy,
  reminderService,
  reminderTriggerHint,
} from '../../services/reminders';
import {
  DateTimeRange,
  DateTimeValue,
  TimeRange,
  TimeValue,
  buildDateTimeRange,
  buildTimeOnlyRange,
  formatDate,
  formatDateTimeDisplay,
  formatTimeDisplay,
  partsFromValue,
  timeStringFromValue,
  timeValueFromString,
  validateEndDateTime,
  validateEndTimeOnly,
  valueFromParts,
} from '../shared/datetime-picker';

const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日'];
const DEFAULT_TIMEZONE = 'Asia/Shanghai';

type PeriodMode = 'once' | 'custom';
type CustomFreq = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'CUSTOM';
type PickerTarget = 'start' | 'end' | 'once' | 'customDate' | 'dailyStart' | 'dailyEnd';
type PickerMode = 'datetime' | 'time' | 'date';

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function nowParts(): { date: string; time: string } {
  const d = new Date();
  return {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  };
}

function toOffsetIso(date: string, time: string): string {
  if (!date || !time) return '';
  return `${date}T${time}:00+08:00`;
}

function fromIso(iso?: string | null): { date: string; time: string } {
  if (!iso) return { date: '', time: '' };
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return { date: '', time: '' };
  const d = new Date(parsed);
  return {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  };
}

function buildWeekdayOptions(selected: number[]) {
  const set = new Set(selected);
  return WEEKDAY_LABELS.map((label, index) => ({
    value: index + 1,
    label: `周${label}`,
    selected: set.has(index + 1),
  }));
}

function buildMonthDayLabels(): string[] {
  return Array.from({ length: 31 }, (_, i) => `${i + 1} 日`);
}

const DATE_TIME_RANGE = buildDateTimeRange(7, 730);
const TIME_ONLY_RANGE = buildTimeOnlyRange();

function displayDateTime(date: string, time: string): string {
  if (!date || !time) return '';
  // Saved activity dates may be older than the picker range; display the saved value.
  return `${date} ${time}`;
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
      heroSub: '已发布活动可改资料与目标天数；时间与频率规则已冻结。',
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

Page({
  /** 本页新上传的概述图 sessionId，已落库的旧图没有该项 */
  overviewSessionByFileId: {} as Record<string, string>,

  data: {
    editingId: '',
    groupId: '',
    planId: '',
    planOptions: [] as Array<{ id: string; name: string }>,
    planIndex: 0,
    requiredInPlan: true,
    targetEnabled: false,
    targetDaysText: '',
    publishedLocked: false,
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
      // 临时隐藏「签到」类型入口，勿删
      // { value: '1', label: '签到' },
    ],
    typeIndex: 0,
    title: '',
    description: '',
    detailsExpanded: false,
    rulesExpanded: false,
    startDate: '',
    startTime: '',
    endDate: '',
    endTime: '',
    startDisplay: '',
    endDisplay: '',
    periodModeOptions: [
      { value: 'once', label: '一次性' },
      { value: 'custom', label: '自定义' },
    ],
    periodMode: 'once' as PeriodMode,
    onceDate: '',
    onceDateDisplay: '',
    customFreqOptions: [
      { value: 'DAILY', label: '每日' },
      { value: 'WEEKLY', label: '每周' },
      { value: 'MONTHLY', label: '每月' },
      { value: 'CUSTOM', label: '自定义日期' },
    ],
    customFreq: 'DAILY' as CustomFreq,
    weekdayOptions: buildWeekdayOptions([]),
    monthDayLabels: buildMonthDayLabels(),
    monthDayIndex: 0,
    customDates: [] as string[],
    customDatePicker: '',
    dailyStartTime: '',
    dailyEndTime: '',
    dailyStartDisplay: '',
    dailyEndDisplay: '',
    limitText: '1',
    imageEnabled: false,
    fileEnabled: false,
    audioEnabled: false,
    audioMinSeconds: '3',
    audioMaxSeconds: '600',
    locationRequired: false,
    allowViewOthers: false,
    /** M16：群组任务默认开；个人活动不展示 */
    openToMembers: true,
    // openToMembersHelp: '开启后，本圈有效成员无需邀请即可打卡；关闭后仅受邀成员可参与',
    interactionEnabled: true,
    interactionLabel: interactionCopy.switchLabel as string,
    interactionHelp: interactionCopy.switchHelp as string,
    systemPushEnabled: false,
    incompleteReminderEnabled: false,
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
    overviewUploading: false,
    submitting: false,
    error: '',
    showPicker: false,
    pickerTitle: '',
    pickerMode: 'datetime' as PickerMode,
    pickerValue: [0, 0, 0] as number[],
    dateTimeRange: DATE_TIME_RANGE as DateTimeRange,
    timeOnlyRange: TIME_ONLY_RANGE as TimeRange,
  },
  pendingKey: '',
  existingRules: null as ActivityRules | null,
  pickerTarget: '' as PickerTarget | '',
  draftPickerValue: [0, 0, 0] as number[],

  toggleDetails() {
    this.setData({ detailsExpanded: !this.data.detailsExpanded });
  },

  toggleRules() {
    this.setData({ rulesExpanded: !this.data.rulesExpanded });
  },

  onLoad(options: { id?: string; groupId?: string; planId?: string }) {
    if (options.groupId) this.setData({ groupId: options.groupId });
    if (options.planId) this.setData({ planId: options.planId });
    const now = nowParts();
    const startDisplay = displayDateTime(now.date, now.time);
    const dailyStart = '09:00';
    const dailyEnd = '18:00';
    const hero = buildHeroCopy({
      editingId: options.id || '',
      groupId: options.groupId || '',
      publishedLocked: false,
    });
    this.setData({
      startDate: now.date,
      startTime: now.time,
      startDisplay,
      onceDate: now.date,
      onceDateDisplay: now.date,
      customDatePicker: now.date,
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
      const planOptions = [{ id: '', name: '独立任务（不归属计划）' }, ...usable.map((p: Plan) => ({ id: p.id, name: p.name }))];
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
        planOptions: [{ id: '', name: '独立任务（不归属计划）' }],
        planIndex: 0,
        planId: '',
      });
    }
  },

  planChange(event: WechatMiniprogram.PickerChange) {
    const planIndex = Number(event.detail.value);
    const planId = this.data.planOptions[planIndex]?.id || '';
    this.markDirty();
    this.setData({ planIndex, planId });
  },

  requiredChange(event: WechatMiniprogram.SwitchChange) {
    this.markDirty();
    this.setData({ requiredInPlan: event.detail.value });
  },

  targetEnabledChange(event: WechatMiniprogram.SwitchChange) {
    this.markDirty();
    const targetEnabled = event.detail.value;
    this.setData({
      targetEnabled,
      targetDaysText: targetEnabled ? this.data.targetDaysText || '30' : '',
      error: '',
    });
  },

  targetDaysInput(event: WechatMiniprogram.Input) {
    this.markDirty();
    this.setData({ targetDaysText: event.detail.value, error: '' });
  },

  /** @deprecated 兼容页面单测旧名；请用 loadActivity */
  async loadDraft(id: string) {
    return this.loadActivity(id);
  },

  async loadActivity(id: string) {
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
      const publishedLocked = activity.status === 'PUBLISHED';
      const rules = activity.rules!;
      this.existingRules = rules;
      const start = fromIso(activity.startAt);
      const end = fromIso(activity.endAt);
      const weekdays = rules.weekdays || [];
      const customDates = rules.customDates || [];
      const monthDays = rules.monthDays || [];

      let periodMode: PeriodMode = 'custom';
      let customFreq: CustomFreq = 'DAILY';
      let onceDate = start.date || nowParts().date;

      if (rules.frequencyType === 'CUSTOM' && customDates.length === 1) {
        periodMode = 'once';
        onceDate = customDates[0];
      } else if (rules.frequencyType === 'DAILY') {
        customFreq = 'DAILY';
      } else if (rules.frequencyType === 'WEEKLY') {
        customFreq = 'WEEKLY';
      } else if (rules.frequencyType === 'MONTHLY') {
        customFreq = 'MONTHLY';
      } else {
        customFreq = 'CUSTOM';
      }

      const hero = buildHeroCopy({
        editingId: id,
        groupId: activity.groupId || this.data.groupId,
        publishedLocked,
      });
      this.setData({
        editReady: true,
        publishedLocked,
        ...hero,
        activityStatus: activity.status,
        ruleVersionHint: formatRuleVersionHint(activity.ruleVersion, activity.ruleEffectiveAt),
        groupId: activity.groupId || this.data.groupId,
        planId: activity.planId || '',
        targetEnabled: activity.targetCheckinDays != null,
        targetDaysText:
          activity.targetCheckinDays != null ? String(activity.targetCheckinDays) : '',
        typeIndex: activity.type === 'CHECKIN' ? 0 : 1,
        title: activity.title,
        description: activity.description || '',
        startDate: start.date,
        startTime: start.time,
        endDate: end.date,
        endTime: end.time,
        startDisplay: displayDateTime(start.date, start.time),
        endDisplay: displayDateTime(end.date, end.time),
        periodMode,
        onceDate,
        onceDateDisplay: onceDate,
        customFreq,
        weekdayOptions: buildWeekdayOptions(weekdays),
        monthDayIndex: Math.max(0, (monthDays[0] || 1) - 1),
        customDates,
        customDatePicker: customDates[0] || start.date || nowParts().date,
        dailyStartTime: rules.dailyStartTime || (periodMode === 'once' ? start.time || '09:00' : ''),
        dailyEndTime: rules.dailyEndTime || (periodMode === 'once' ? end.time || '18:00' : ''),
        dailyStartDisplay: displayTime(
          rules.dailyStartTime || (periodMode === 'once' ? start.time || '09:00' : ''),
        ),
        dailyEndDisplay: displayTime(
          rules.dailyEndTime || (periodMode === 'once' ? end.time || '18:00' : ''),
        ),
        limitText: String(rules.dailySubmissionLimit),
        imageEnabled: rules.contentRule.image.enabled,
        fileEnabled: rules.contentRule.file.enabled,
        audioEnabled: Boolean(rules.contentRule.audio?.enabled),
        audioMinSeconds: String((rules.contentRule.audio?.minDurationMs ?? DEFAULT_READING_AUDIO.minDurationMs ?? 3000) / 1000),
        audioMaxSeconds: String((rules.contentRule.audio?.maxDurationMs ?? DEFAULT_READING_AUDIO.maxDurationMs ?? 600000) / 1000),
        locationRequired: Boolean(
          rules.contentRule.location?.enabled && rules.contentRule.location?.required,
        ),
        allowViewOthers: rules.allowViewOthers,
        openToMembers: activity.groupId
          ? activity.openToMembers !== false
          : true,
        interactionEnabled: activity.interactionEnabled !== false,
        reminderTriggerHint: reminderTriggerHint(rules),
        coverFileId: activity.coverFileId || null,
        coverPreview: await resolvePreviewUrl(activity.coverFileId),
        coverLocalPath: '',
        coverSizeBytes: 0,
        coverSizeLabel: '',
        clearCover: false,
        overviewFileIds: activity.overviewMediaFileIds || [],
      });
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
          const sessions = { ...this.overviewSessionByFileId };
          for (const file of result.tempFiles || []) {
            if (ids.length >= OVERVIEW_MEDIA_MAX.image) break;
            const uploaded = await uploadOverviewMedia({
              path: file.tempFilePath,
              sizeBytes: file.size || 1,
              nameHint: file.tempFilePath.split('/').pop(),
              activityId: this.data.editingId || undefined,
            });
            ids.push(uploaded.fileId);
            if (uploaded.sessionId) sessions[uploaded.fileId] = uploaded.sessionId;
          }
          this.overviewSessionByFileId = sessions;
          this.markDirty();
          this.setData({ overviewFileIds: ids });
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

  clearOverview() {
    if (this.data.submitting || this.data.overviewUploading) return;
    const sessionIds = Object.values(this.overviewSessionByFileId);
    this.overviewSessionByFileId = {};
    this.markDirty();
    this.setData({ overviewFileIds: [] });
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

  openMakeupRule() {
    if (!this.data.editingId || this.data.typeIndex !== 0) return;
    wx.navigateTo({
      url: `${ROUTES.makeupRule}?activityId=${encodeURIComponent(this.data.editingId)}`,
    });
  },

  markDirty() {
    this.pendingKey = '';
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

  openStartDateTime() {
    const value = valueFromParts(DATE_TIME_RANGE, this.data.startDate, this.data.startTime);
    this.openPicker('start', 'datetime', '选择开始时间', value);
  },

  openEndDateTime() {
    const seedDate = this.data.endDate || this.data.startDate || formatDate(new Date());
    const seedTime = this.data.endTime || this.data.startTime || '23:59';
    const value = valueFromParts(DATE_TIME_RANGE, seedDate, seedTime);
    this.openPicker('end', 'datetime', '选择结束时间', value);
  },

  openOnceDate() {
    const dates = DATE_TIME_RANGE[0];
    const index = Math.max(0, dates.indexOf(this.data.onceDate || formatDate(new Date())));
    this.openPicker('once', 'date', '选择活动日期', [index]);
  },

  openAddCustomDate() {
    const dates = DATE_TIME_RANGE[0];
    const seed = this.data.customDatePicker || formatDate(new Date());
    const index = Math.max(0, dates.indexOf(seed));
    this.openPicker('customDate', 'date', '添加自定义日期', [index]);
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

    if (target === 'start') {
      const parts = partsFromValue(DATE_TIME_RANGE, value as DateTimeValue);
      const patch: Record<string, string> = {
        startDate: parts.date,
        startTime: parts.time,
        startDisplay: formatDateTimeDisplay(DATE_TIME_RANGE, value as DateTimeValue),
      };
      if (this.data.endDate && this.data.endTime) {
        const endValue = valueFromParts(DATE_TIME_RANGE, this.data.endDate, this.data.endTime);
        const fixed = validateEndDateTime(value as DateTimeValue, endValue);
        const endParts = partsFromValue(DATE_TIME_RANGE, fixed);
        patch.endDate = endParts.date;
        patch.endTime = endParts.time;
        patch.endDisplay = formatDateTimeDisplay(DATE_TIME_RANGE, fixed);
      }
      this.setData(patch);
    } else if (target === 'end') {
      const startValue = valueFromParts(DATE_TIME_RANGE, this.data.startDate, this.data.startTime);
      const fixed = validateEndDateTime(startValue, value as DateTimeValue);
      const parts = partsFromValue(DATE_TIME_RANGE, fixed);
      this.setData({
        endDate: parts.date,
        endTime: parts.time,
        endDisplay: formatDateTimeDisplay(DATE_TIME_RANGE, fixed),
      });
    } else if (target === 'once') {
      const date = DATE_TIME_RANGE[0][value[0]] || formatDate(new Date());
      this.setData({ onceDate: date, onceDateDisplay: date });
    } else if (target === 'customDate') {
      const date = DATE_TIME_RANGE[0][value[0]] || formatDate(new Date());
      if (this.data.customDates.indexOf(date) < 0) {
        const customDates = this.data.customDates.concat(date).sort();
        this.setData({ customDates, customDatePicker: date });
      } else {
        this.setData({ customDatePicker: date });
      }
    } else if (target === 'dailyStart') {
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

  clearEndAt() {
    this.setData({ endDate: '', endTime: '', endDisplay: '' });
    this.markDirty();
  },

  applyPeriodMode(periodMode: PeriodMode) {
    const patch: Record<string, string | PeriodMode> = { periodMode };
    if (periodMode === 'once') {
      if (!this.data.onceDate) {
        const date = this.data.startDate || formatDate(new Date());
        patch.onceDate = date;
        patch.onceDateDisplay = date;
      }
      if (!this.data.dailyStartTime || !this.data.dailyEndTime) {
        const dailyStart = this.data.dailyStartTime || this.data.startTime || '09:00';
        const dailyEnd = this.data.dailyEndTime || '18:00';
        patch.dailyStartTime = dailyStart;
        patch.dailyEndTime = dailyEnd;
        patch.dailyStartDisplay = displayTime(dailyStart);
        patch.dailyEndDisplay = displayTime(dailyEnd);
      }
    }
    this.setData(patch);
    this.markDirty();
  },

  periodModeChange(event: WechatMiniprogram.RadioGroupChange) {
    this.applyPeriodMode(event.detail.value as PeriodMode);
  },

  periodModeTap(event: WechatMiniprogram.TouchEvent) {
    const periodMode = event.currentTarget.dataset.value as PeriodMode;
    if (!periodMode || periodMode === this.data.periodMode) return;
    this.applyPeriodMode(periodMode);
  },

  customFreqChange(event: WechatMiniprogram.RadioGroupChange) {
    this.setData({ customFreq: event.detail.value as CustomFreq });
    this.markDirty();
  },

  customFreqTap(event: WechatMiniprogram.TouchEvent) {
    const customFreq = event.currentTarget.dataset.value as CustomFreq;
    if (!customFreq || customFreq === this.data.customFreq) return;
    this.setData({ customFreq });
    this.markDirty();
  },

  toggleWeekday(event: WechatMiniprogram.TouchEvent) {
    const day = Number(event.currentTarget.dataset.day);
    const selected = this.data.weekdayOptions.filter((item) => item.selected).map((item) => item.value);
    const next = selected.includes(day) ? selected.filter((value) => value !== day) : selected.concat(day).sort((a, b) => a - b);
    this.setData({ weekdayOptions: buildWeekdayOptions(next) });
    this.markDirty();
  },

  monthDayChange(event: WechatMiniprogram.PickerChange) {
    this.setData({ monthDayIndex: Number(event.detail.value) });
    this.markDirty();
  },

  removeCustomDate(event: WechatMiniprogram.TouchEvent) {
    const date = String(event.currentTarget.dataset.date || '');
    this.setData({ customDates: this.data.customDates.filter((item) => item !== date) });
    this.markDirty();
  },

  clearDailyWindow() {
    this.setData({
      dailyStartTime: '',
      dailyEndTime: '',
      dailyStartDisplay: '',
      dailyEndDisplay: '',
    });
    this.markDirty();
  },

  limitInput(event: WechatMiniprogram.Input) {
    this.setData({ limitText: event.detail.value });
    this.markDirty();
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

  audioMinInput(event: WechatMiniprogram.Input) {
    this.setData({ audioMinSeconds: event.detail.value });
    this.markDirty();
  },

  audioMaxInput(event: WechatMiniprogram.Input) {
    this.setData({ audioMaxSeconds: event.detail.value });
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
      await reminderService.updateActivitySettings(activityId, {
        systemPushEnabled: this.data.systemPushEnabled,
        incompleteReminderEnabled: this.data.incompleteReminderEnabled,
      });
    } catch (failure) {
      throw new AppError(mapReminderError(failure), 'VALIDATION_FAILED');
    }
  },

  buildFrequencyRules(rules: ActivityRules) {
    delete rules.weekdays;
    delete rules.monthDays;
    delete rules.customDates;

    if (this.data.periodMode === 'once') {
      // 一次性活动走 CUSTOM，必须带 YYYY-MM-DD 的 customDates
      const onceDate = this.data.onceDate || this.data.startDate;
      rules.frequencyType = 'CUSTOM';
      rules.customDates = onceDate ? [onceDate] : [];
      return;
    }

    const freq = this.data.customFreq as FrequencyType;
    rules.frequencyType = freq;
    if (freq === 'WEEKLY') {
      rules.weekdays = this.data.weekdayOptions.filter((item) => item.selected).map((item) => item.value);
    } else if (freq === 'MONTHLY') {
      rules.monthDays = [this.data.monthDayIndex + 1];
    } else if (freq === 'CUSTOM') {
      rules.customDates = this.data.customDates.slice();
    }
    // DAILY：不传 weekdays / monthDays / customDates
  },

  resolveTargetCheckinDays(type: 'CHECKIN' | 'SIGNIN'): { value: number | null; error: string } {
    if (type !== 'CHECKIN' || !this.data.targetEnabled) return { value: null, error: '' };
    const raw = this.data.targetDaysText.trim();
    if (!raw) return { value: null, error: '请填写目标打卡天数，或关闭目标开关' };
    const value = Number(raw);
    const error = validateTargetCheckinDays(value);
    return { value: error ? null : value, error };
  },

  async submit() {
    if (this.data.submitting || this.data.loading || (this.data.editingId && !this.data.editReady)) return;
    await harvestSubscribeQuota();

    const type = this.data.typeIndex === 0 ? 'CHECKIN' : 'SIGNIN';
    const target = this.resolveTargetCheckinDays(type);
    if (target.error) {
      this.setData({ error: target.error });
      return;
    }

    // 已发布：仅提交资料与目标天数，避免误改冻结规则触发 409
    if (this.data.editingId && this.data.publishedLocked) {
      const publishedInput: PublishedActivityUpdateInput = {
        title: this.data.title.trim(),
        description: this.data.description.trim(),
        overviewMediaFileIds: this.data.overviewFileIds,
        targetCheckinDays: type === 'CHECKIN' ? target.value : null,
      };
      if (this.data.groupId) publishedInput.openToMembers = Boolean(this.data.openToMembers);
      if (type === 'CHECKIN') publishedInput.interactionEnabled = Boolean(this.data.interactionEnabled);
      if (Array.from(publishedInput.title).length < 2 || Array.from(publishedInput.title).length > 100) {
        this.setData({ error: '活动名称需为 2–100 个字' });
        return;
      }
      if (type === 'CHECKIN' && target.value != null && this.existingRules) {
        const startAt =
          this.data.periodMode === 'once'
            ? toOffsetIso(this.data.onceDate, this.data.dailyStartTime || this.data.startTime)
            : toOffsetIso(this.data.startDate, this.data.startTime);
        const endAt =
          this.data.periodMode === 'once'
            ? toOffsetIso(this.data.onceDate, this.data.dailyEndTime || this.data.endTime)
            : toOffsetIso(this.data.endDate, this.data.endTime);
        const scheduleError = validateTargetFitsSchedule({
          targetCheckinDays: target.value,
          startAt,
          endAt: endAt || null,
          rules: this.existingRules,
        });
        if (scheduleError) {
          this.setData({ error: scheduleError });
          return;
        }
      }
      this.setData({ submitting: true, error: '' });
      try {
        if (this.data.coverLocalPath) {
          const uploaded = await uploadProfileImage({
            path: this.data.coverLocalPath,
            sizeBytes: this.data.coverSizeBytes || 1,
            nameHint: this.data.coverLocalPath.split('/').pop(),
            activityId: this.data.editingId,
            scene: 'cover',
          });
          publishedInput.coverFileId = uploaded.fileId;
        } else if (this.data.clearCover) {
          publishedInput.coverFileId = null;
        } else if (this.data.coverFileId) {
          publishedInput.coverFileId = this.data.coverFileId;
        }
        await activityService.update(this.data.editingId, publishedInput);
        await this.saveReminderSettings(this.data.editingId);
        // 概述图已绑定活动：仅清本地 session 映射，勿 cancel
        this.overviewSessionByFileId = {};
        wx.navigateBack({ delta: 1 });
      } catch (failure) {
        this.setData({ error: failure instanceof AppError ? failure.message : '保存失败，请重试' });
      } finally {
        this.setData({ submitting: false });
      }
      return;
    }

    if (this.data.typeIndex === 0 && this.data.audioEnabled) {
      const min = Number(this.data.audioMinSeconds);
      const max = Number(this.data.audioMaxSeconds);
      if (!Number.isInteger(min) || !Number.isInteger(max) || min < 3 || max > 600 || min > max) {
        this.setData({ error: '录音时长请设置为 3–600 秒，且最长时长不得短于最短时长' });
        return;
      }
    }

    const rules = this.existingRules
      ? (JSON.parse(JSON.stringify(this.existingRules)) as ActivityRules)
      : defaultRules(type);

    this.buildFrequencyRules(rules);
    delete rules.dailyStartTime;
    delete rules.dailyEndTime;
    if (this.data.dailyStartTime) rules.dailyStartTime = this.data.dailyStartTime;
    if (this.data.dailyEndTime) rules.dailyEndTime = this.data.dailyEndTime;
    rules.allowViewOthers = this.data.allowViewOthers;

    if (type === 'CHECKIN') {
      rules.dailySubmissionLimit = Number(this.data.limitText);
      rules.contentRule.text.enabled = true;
      rules.contentRule.image.enabled = this.data.imageEnabled;
      rules.contentRule.file.enabled = this.data.fileEnabled;
      if (this.data.audioEnabled) {
        rules.contentRule.audio = {
          ...DEFAULT_READING_AUDIO,
          enabled: true,
          required: false,
          minDurationMs: Number(this.data.audioMinSeconds) * 1000,
          maxDurationMs: Number(this.data.audioMaxSeconds) * 1000,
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

    if (this.data.periodMode === 'once') {
      if (!this.data.onceDate) {
        this.setData({ error: '请选择活动日期' });
        return;
      }
      if (!this.data.dailyStartTime || !this.data.dailyEndTime) {
        this.setData({ error: '请选择活动时段' });
        return;
      }
      if (this.data.dailyStartTime >= this.data.dailyEndTime) {
        this.setData({ error: '结束时段必须晚于开始时段' });
        return;
      }
    }
    if (this.data.periodMode === 'custom' && this.data.customFreq === 'CUSTOM' && !this.data.customDates.length) {
      this.setData({ error: '自定义频率需要日期' });
      return;
    }
    if (this.data.periodMode === 'custom' && this.data.customFreq === 'WEEKLY') {
      const selected = this.data.weekdayOptions.some((item) => item.selected);
      if (!selected) {
        this.setData({ error: '请选择每周重复的星期' });
        return;
      }
    }

    // 一次性：日期 → customDates；时段 → dailyStart/End；起止时间与时段对齐
    // 自定义：起止时间用「活动时间」；每日时段可选写入 rules
    const startAt =
      this.data.periodMode === 'once'
        ? toOffsetIso(this.data.onceDate, this.data.dailyStartTime)
        : toOffsetIso(this.data.startDate, this.data.startTime);
    const endAt =
      this.data.periodMode === 'once'
        ? toOffsetIso(this.data.onceDate, this.data.dailyEndTime)
        : toOffsetIso(this.data.endDate, this.data.endTime);
    const input: CreateActivityInput = {
      type,
      title: this.data.title.trim(),
      description: this.data.description.trim(),
      timezone: DEFAULT_TIMEZONE,
      startAt,
      rules,
      overviewMediaFileIds: this.data.overviewFileIds,
      targetCheckinDays: type === 'CHECKIN' ? target.value : null,
    };
    if (this.data.groupId && !this.data.editingId) input.groupId = this.data.groupId;
    if (this.data.groupId) input.openToMembers = Boolean(this.data.openToMembers);
    if (type === 'CHECKIN') input.interactionEnabled = Boolean(this.data.interactionEnabled);
    if (!this.data.editingId && this.data.groupId && this.data.planId && type === 'CHECKIN') {
      input.planId = this.data.planId;
      input.requiredInPlan = this.data.requiredInPlan;
    }
    if (endAt) input.endAt = endAt;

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
          activityId: this.data.editingId || undefined,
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
        const { type: _type, groupId: _groupId, ...update } = input;
        void _type;
        void _groupId;
        result = await activityService.update(this.data.editingId, update);
      } else {
        if (!this.pendingKey) this.pendingKey = await newIdempotencyKey();
        result = await activityService.create(input, this.pendingKey);
      }
      await this.saveReminderSettings(result.id);
      this.pendingKey = '';
      // 概述图已绑定活动：仅清本地 session 映射，勿 cancel
      this.overviewSessionByFileId = {};
      if (this.data.editingId) wx.navigateBack({ delta: 1 });
      else wx.redirectTo({ url: `${ROUTES.activityDetail}?id=${encodeURIComponent(result.id)}` });
    } catch (failure) {
      this.setData({ error: failure instanceof AppError ? failure.message : '保存失败，请重试' });
    } finally {
      this.setData({ submitting: false });
    }
  },

  onUnload() {
    const sessionIds = Object.values(this.overviewSessionByFileId || {});
    this.overviewSessionByFileId = {};
    if (sessionIds.length) void this.cancelOverviewSessions(sessionIds);
  },
});
