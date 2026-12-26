import { showToast } from '../../utils/ui-overlay';
import { ROUTES } from '../../constants/routes';
import { activityService } from '../../services/activities';
import {
  deliveryStatusLabel,
  hasAcceptedSubscription,
  mapReminderError,
  reminderCopy,
  reminderService,
  requestSubscribeAndReport,
  resolveReminderTemplateId,
  subscriptionStatusLabel,
  weekdaysLabel,
  type MyRemindersState,
  type PersonalReminderRule,
  type ReminderDelivery,
} from '../../services/reminders';

type RuleRow = PersonalReminderRule & { weekdaysText: string; statusText: string };
type DeliveryRow = ReminderDelivery & { label: string };

Page({
  data: {
    loading: true as boolean,
    loadFailed: false as boolean,
    saving: false as boolean,
    subscribing: false as boolean,
    optOut: false as boolean,
    subscribed: false as boolean,
    statusText: '' as string,
    subtitle: reminderCopy.subtitle as string,
    optOutLabel: reminderCopy.optOutLabel as string,
    optOutHelp: reminderCopy.optOutHelp as string,
    subscribeCta: reminderCopy.subscribeCta as string,
    noRules: reminderCopy.noRules as string,
    deliveryEmpty: reminderCopy.deliveryEmpty as string,
    rules: [] as RuleRow[],
    deliveries: [] as DeliveryRow[],
    error: '' as string,
  },

  onLoad() {
  },

  onShow() {
    void this.load();
  },

  async load() {
    this.setData({ loading: true, loadFailed: false, error: '' });
    try {
      const state = await reminderService.getMyReminders();
      await this.applyState(state);
    } catch (error) {
      this.setData({
        loading: false,
        loadFailed: true,
        error: mapReminderError(error),
      });
    }
  },

  async applyState(state: MyRemindersState) {
    const subscribed = hasAcceptedSubscription(state);
    const rawRules = state.rules || [];
    const rules: RuleRow[] = [];
    for (const rule of rawRules.slice(0, 20)) {
      let activityTitle = rule.activityTitle || '';
      if (!activityTitle) {
        try {
          const activity = await activityService.get(rule.activityId);
          activityTitle = activity.title || '打卡活动';
        } catch {
          activityTitle = '打卡活动';
        }
      }
      rules.push({
        ...rule,
        activityTitle,
        weekdaysText: weekdaysLabel(rule.weekdays),
        statusText: rule.enabled ? `${rule.remindTime} · ${weekdaysLabel(rule.weekdays)}` : '已关闭',
      });
    }
    const deliveries = (state.deliveries || []).slice(0, 8).map((row) => ({
      ...row,
      label: deliveryStatusLabel(row),
    }));
    this.setData({
      loading: false,
      loadFailed: false,
      optOut: Boolean(state.incompleteOptOut),
      subscribed,
      statusText: subscriptionStatusLabel(state),
      subscribeCta: subscribed ? reminderCopy.subscribeRenewCta : reminderCopy.subscribeCta,
      rules,
      deliveries,
      error: '',
    });
  },

  async onOptOutChange(event: WechatMiniprogram.SwitchChange) {
    const next = Boolean(event.detail.value);
    const prev = this.data.optOut;
    this.setData({ saving: true, optOut: next });
    try {
      const state = await reminderService.updatePreferences({ incompleteOptOut: next });
      await this.applyState(state);
      showToast({ title: next ? '已关闭未打卡提醒' : '已恢复未打卡提醒偏好', icon: 'none' });
    } catch (error) {
      this.setData({ optOut: prev, error: mapReminderError(error) });
      showToast({ title: mapReminderError(error), icon: 'none' });
    } finally {
      this.setData({ saving: false });
    }
  },

  async onSubscribe() {
    if (this.data.subscribing || this.data.saving) return;
    this.setData({ subscribing: true, error: '' });
    try {
      // 微信订阅弹窗要求用户点击手势；点击后不能先等待网络请求。
      const result = await requestSubscribeAndReport(resolveReminderTemplateId());
      const accepted = result.grantStatus === 'ACCEPT';
      this.setData({
        subscribed: accepted,
        statusText: accepted ? `剩余 ${Math.max(0, Number(result.availableCount || 0))} 次` : reminderCopy.unsubscribed,
        subscribeCta: accepted ? reminderCopy.subscribeRenewCta : reminderCopy.subscribeCta,
      });
      if (!accepted) {
        showToast({ title: reminderCopy.noQuota, icon: 'none' });
      } else {
        showToast({ title: result.message, icon: 'none' });
      }
      await this.load();
    } catch (error) {
      const message = mapReminderError(error);
      this.setData({ error: message });
      showToast({ title: message, icon: 'none' });
    } finally {
      this.setData({ subscribing: false });
    }
  },

  openRule(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    if (!id) return;
    wx.navigateTo({
      url: `${ROUTES.personalReminder}?activityId=${encodeURIComponent(id)}`,
    });
  },

});
