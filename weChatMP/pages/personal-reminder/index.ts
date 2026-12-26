import { showModal, showToast } from '../../utils/ui-overlay';
import {
  defaultPersonalRule,
  hasAcceptedSubscription,
  mapReminderError,
  reminderCopy,
  reminderService,
  requestSubscribeAndReport,
  resolveReminderTemplateId,
  subscriptionStatusLabel,
  validatePersonalRule,
  WEEKDAY_OPTIONS,
  type PersonalReminderRule,
} from '../../services/reminders';
import { activityService } from '../../services/activities';
import { AppError } from '../../services/http';

const DEFAULT_TIMEZONE = 'Asia/Shanghai';

Page({
  data: {
    activityId: '',
    activityTitle: '',
    loading: true,
    saving: false,
    deleting: false,
    error: '',
    subscribed: false,
    subscriptionText: reminderCopy.unsubscribed as string,
    enabled: true,
    remindTime: '20:00',
    weekdays: [] as number[],
    weekdayOptions: WEEKDAY_OPTIONS.map((item) => ({
      ...item,
      selected: false,
    })),
    personalHelp: reminderCopy.personalHelp as string,
    weekdaysHelp: reminderCopy.weekdaysHelp as string,
    hasRule: false,
  },

  onLoad(options: { activityId?: string }) {
    const activityId = String(options.activityId || '').trim();
    if (!activityId) {
      this.setData({ loading: false, error: '缺少活动 ID' });
      return;
    }
    this.setData({ activityId });
    void this.load();
  },

  async load() {
    const { activityId } = this.data;
    this.setData({ loading: true, error: '' });
    try {
      const [activity, rule, me] = await Promise.all([
        activityService.get(activityId),
        reminderService.getPersonalRule(activityId).catch(() => null),
        reminderService.getMyReminders().catch(() => null),
      ]);
      const fallback = defaultPersonalRule(activityId, DEFAULT_TIMEZONE);
      const current = (rule && (rule as PersonalReminderRule).activityId ? rule : null) || fallback;
      const weekdays = Array.isArray(current.weekdays) ? current.weekdays : [];
      const subscribed = hasAcceptedSubscription(me || undefined);
      this.setData({
        loading: false,
        activityTitle: activity.title || '打卡活动',
        subscribed,
        subscriptionText: subscriptionStatusLabel(me || undefined),
        enabled: current.enabled !== false,
        remindTime: current.remindTime || '20:00',
        weekdays,
        weekdayOptions: WEEKDAY_OPTIONS.map((item) => ({
          ...item,
          selected: weekdays.includes(item.value),
        })),
        hasRule: Boolean(rule && (rule as PersonalReminderRule).activityId),
      });
    } catch (error) {
      this.setData({
        loading: false,
        error: error instanceof AppError ? mapReminderError(error) : mapReminderError(error),
      });
    }
  },

  onEnabledChange(event: WechatMiniprogram.SwitchChange) {
    this.setData({ enabled: Boolean(event.detail.value) });
  },

  onTimeChange(event: WechatMiniprogram.PickerChange) {
    this.setData({ remindTime: String(event.detail.value || '20:00') });
  },

  toggleWeekday(event: WechatMiniprogram.TouchEvent) {
    const value = Number(event.currentTarget.dataset.value);
    if (!Number.isInteger(value)) return;
    const selected = new Set(this.data.weekdays);
    if (selected.has(value)) selected.delete(value);
    else selected.add(value);
    const weekdays = [...selected].sort((a, b) => a - b);
    this.setData({
      weekdays,
      weekdayOptions: WEEKDAY_OPTIONS.map((item) => ({
        ...item,
        selected: weekdays.includes(item.value),
      })),
    });
  },

  /** 一次性订阅：保存时再申请一次额度（同手势内弹窗）。 */
  async grantOnSave(): Promise<{ accepted: boolean }> {
    try {
      // 订阅弹窗必须跟在点击手势后，不能先等网络。
      const result = await requestSubscribeAndReport(resolveReminderTemplateId());
      const accepted = result.grantStatus === 'ACCEPT';
      this.setData({
        subscribed: accepted || this.data.subscribed,
        subscriptionText: accepted || this.data.subscribed ? reminderCopy.subscribed : reminderCopy.unsubscribed,
      });
      return { accepted };
    } catch {
      return { accepted: false };
    }
  },

  async save() {
    if (this.data.saving || this.data.deleting || !this.data.activityId) return;
    const input = {
      enabled: this.data.enabled,
      remindTime: this.data.remindTime,
      timezone: DEFAULT_TIMEZONE,
      weekdays: this.data.weekdays,
      skipWhenCompleted: true,
    };
    const invalid = validatePersonalRule(input);
    if (invalid) {
      this.setData({ error: invalid });
      return;
    }
    this.setData({ saving: true, error: '' });
    try {
      let grantAccepted = false;
      if (input.enabled) {
        const grant = await this.grantOnSave();
        grantAccepted = grant.accepted;
      }

      await reminderService.putPersonalRule(this.data.activityId, input);
      this.setData({ hasRule: true });

      const title = !input.enabled
        ? reminderCopy.personalDisabled
        : grantAccepted
          ? reminderCopy.personalSavedWithGrant
          : reminderCopy.personalSavedNeedGrant;
      showToast({ title, icon: 'none' });
    } catch (error) {
      this.setData({ error: mapReminderError(error) });
    } finally {
      this.setData({ saving: false });
    }
  },

  async removeRule() {
    if (!this.data.hasRule || this.data.deleting || !this.data.activityId) return;
    const confirm = await new Promise<boolean>((resolve) => {
      showModal({
        title: '删除个人提醒',
        content: '删除后可重新设置。确定删除？',
        success: (res) => resolve(Boolean(res.confirm)),
      });
    });
    if (!confirm) return;
    this.setData({ deleting: true, error: '' });
    try {
      await reminderService.deletePersonalRule(this.data.activityId);
      this.setData({
        hasRule: false,
        ...defaultPersonalRule(this.data.activityId, DEFAULT_TIMEZONE),
        weekdayOptions: WEEKDAY_OPTIONS.map((item) => ({ ...item, selected: false })),
      });
      showToast({ title: reminderCopy.personalDeleted, icon: 'none' });
    } catch (error) {
      this.setData({ error: mapReminderError(error) });
    } finally {
      this.setData({ deleting: false });
    }
  },
});
