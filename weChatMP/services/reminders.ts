import { env } from '../config/env';
import { request, AppError } from './http';
import type { Activity, ActivityRules } from './activities';
import { newIdempotencyKey } from '../utils/idempotency';

/** M15-PM-01 R1 / M15-BE-01 */
export interface ActivityReminderSettings {
  systemPushEnabled: boolean;
  incompleteReminderEnabled: boolean;
}

export type WechatGrantStatus = 'ACCEPT' | 'REJECT' | 'BAN';

export interface WechatSubscriptionReport {
  templateId: string;
  grantStatus: WechatGrantStatus;
}

export interface WechatSubscriptionGrant {
  templateId: string;
  grantStatus: WechatGrantStatus | string;
  availableCount: number;
}

export interface ReminderPreferencesInput {
  incompleteOptOut: boolean;
}

/** M6-PM-01：每用户×活动个人提醒规则 */
export interface PersonalReminderRule {
  activityId: string;
  enabled: boolean;
  remindTime: string;
  timezone: string;
  weekdays: number[];
  skipWhenCompleted: boolean;
  activityTitle?: string;
}

export interface ReminderDelivery {
  activityId: string;
  purpose: string;
  businessDate: string;
  status: string;
  skipReason?: string | null;
  errorCode?: string | null;
  attempts?: number;
  updatedAt?: string;
}

export interface MyRemindersState {
  incompleteOptOut: boolean;
  timezone: string;
  subscriptions: WechatSubscriptionGrant[];
  rules?: PersonalReminderRule[];
  deliveries?: ReminderDelivery[];
}

export type PersonalReminderRuleInput = {
  enabled: boolean;
  remindTime: string;
  timezone: string;
  weekdays?: number[];
  skipWhenCompleted?: boolean;
};

export const WEEKDAY_OPTIONS = [
  { value: 1, label: '一' },
  { value: 2, label: '二' },
  { value: 3, label: '三' },
  { value: 4, label: '四' },
  { value: 5, label: '五' },
  { value: 6, label: '六' },
  { value: 7, label: '日' },
] as const;

export const TIMEZONE_OPTIONS = [
  'Asia/Shanghai',
  'Asia/Hong_Kong',
  'Asia/Taipei',
  'Asia/Tokyo',
  'UTC',
] as const;

export const reminderCopy = {
  title: '打卡与消息提醒',
  subtitle: '查看提醒次数，管理个人提醒。',
  incompleteLabel: '未打卡提醒',
  incompleteHelp: '结束前通知未完成的成员',
  systemPushLabel: '系统推送',
  systemPushHelp: '活动关键节点通知',
  triggerWithEnd: '每日结束前 30 分钟发送',
  triggerDefault: '未设结束时间时，默认 20:00 发送',
  deliveryNote: '需成员授权后才能收到',
  personalSheetHelp: '自定义时间提醒自己',
  subscribeCta: '开启提醒',
  subscribeRenewCta: '补充次数',
  needSubscribe: '请先开启提醒授权',
  rejected: '你已关闭订阅，可在微信设置中重新允许后再点「开启提醒」',
  noQuota: '提醒次数已用完，点「补充次数」或去打卡时允许订阅即可',
  subscribed: '可提醒',
  unsubscribed: '暂无次数',
  ownerDisabled: '圈主未开启未打卡提醒',
  optOutLabel: '不接收未打卡提醒',
  optOutHelp: '只影响创建者发的未打卡提醒，不影响你自己设的个人提醒。',
  switchSaved: '提醒设置已保存（立即生效）',
  notCreator: '仅活动创建者可配置提醒开关',
  templateMissing: '提醒暂不可用',
  forbidden: '无权操作提醒设置',
  notFound: '活动不存在或无权访问',
  unavailable: '提醒服务暂不可用，请稍后重试',
  personalTitle: '个人打卡提醒',
  personalHelp: '保存、打卡或加入时可申请提醒次数，需你允许授权；开启提醒不等于无限推送。',
  coexistHelp: '同日同活动只会发一条提醒，个人设置优先。',
  skipLabel: '当日已打卡则跳过',
  weekdaysHelp: '不选则每天提醒',
  personalSaved: '个人提醒已保存',
  personalSavedWithGrant: '已保存，并完成提醒授权',
  personalSavedNeedGrant: '已保存；若要收微信提醒，请再保存并允许授权',
  personalDisabled: '已关闭该活动的个人提醒',
  personalDeleted: '已删除该活动的个人提醒',
  noRules: '还没有个人提醒，可在打卡活动详情里设置。',
  deliveryEmpty: '暂无记录',
} as const;

export function defaultPersonalRule(activityId: string, timezone = 'Asia/Shanghai'): PersonalReminderRule {
  return {
    activityId,
    enabled: true,
    remindTime: '20:00',
    timezone: timezone || 'Asia/Shanghai',
    weekdays: [],
    skipWhenCompleted: true,
  };
}

export function validatePersonalRule(input: PersonalReminderRuleInput): string {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(input.remindTime || '').trim())) {
    return '请选择有效的提醒时刻（HH:mm）';
  }
  if (!String(input.timezone || '').trim()) return '请选择时区';
  const days = input.weekdays || [];
  if (days.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) return '星期选择无效';
  if (new Set(days).size !== days.length) return '星期不可重复';
  return '';
}

export function weekdaysLabel(weekdays?: number[] | null): string {
  if (!weekdays?.length) return '每天';
  const map = Object.fromEntries(WEEKDAY_OPTIONS.map((item) => [item.value, item.label]));
  return `周${weekdays
    .slice()
    .sort((a, b) => a - b)
    .map((d) => map[d] || d)
    .join('')}`;
}

export function deliveryStatusLabel(row: ReminderDelivery): string {
  const purpose = row.purpose === 'PERSONAL_REMINDER' ? '个人提醒' : '未打卡提醒';
  const status = String(row.status || '').toUpperCase();
  if (status === 'SENT' || status === 'DELIVERED' || status === 'SUCCEEDED') {
    return `${row.businessDate} · ${purpose} · 已发送`;
  }
  if (status === 'SKIPPED') {
    return `${row.businessDate} · ${purpose} · 未发送`;
  }
  if (status === 'FAILED') {
    return `${row.businessDate} · ${purpose} · 发送失败`;
  }
  if (status === 'PENDING' || status === 'QUEUED' || status === 'PROCESSING') {
    return `${row.businessDate} · ${purpose} · 准备中`;
  }
  return `${row.businessDate} · ${purpose}`;
}

export function subscriptionDebugLabel(state?: Pick<MyRemindersState, 'subscriptions'> | null): string {
  if (!state?.subscriptions?.length) return '无订阅记录';
  const tmpl = resolveReminderTemplateId(state);
  const matched = state.subscriptions.find((row) => {
    const rowTmpl = String(row.templateId || '').trim();
    return !tmpl || !rowTmpl || rowTmpl === tmpl;
  });
  const row = matched || state.subscriptions[0];
  const status = String(row.grantStatus || '').toUpperCase() || 'UNKNOWN';
  const count = Number(row.availableCount || 0);
  const id = String(row.templateId || tmpl || '').trim();
  const shortId = id ? `${id.slice(0, 8)}…` : '无模板';
  return `${status} · 余量${count} · ${shortId}`;
}

export function defaultReminderSettings(): ActivityReminderSettings {
  return { systemPushEnabled: true, incompleteReminderEnabled: true };
}

export function canEditActivityReminders(
  activity: Pick<Activity, 'ownerId' | 'type' | 'status'> | null | undefined,
  selfId?: string | null,
): boolean {
  if (!activity || !selfId) return false;
  if (activity.type !== 'CHECKIN') return false;
  if (activity.status === 'ENDED' || activity.status === 'ARCHIVED') return false;
  return Boolean(activity.ownerId) && activity.ownerId === selfId;
}

export function reminderTriggerHint(rules?: Pick<ActivityRules, 'dailyEndTime'> | null): string {
  if (rules?.dailyEndTime) return reminderCopy.triggerWithEnd;
  return reminderCopy.triggerDefault;
}

export function memberReminderHint(settings?: Partial<ActivityReminderSettings> | null): string {
  if (settings && settings.incompleteReminderEnabled === false) return reminderCopy.ownerDisabled;
  return reminderCopy.incompleteHelp;
}

export function totalAvailableCount(state?: Pick<MyRemindersState, 'subscriptions'> | null): number {
  if (!state?.subscriptions?.length) return 0;
  return state.subscriptions.reduce((sum, row) => sum + Math.max(0, Number(row.availableCount || 0)), 0);
}

export function resolveReminderTemplateId(state?: Pick<MyRemindersState, 'subscriptions'> | null): string {
  const fromEnv = String(env.reminderTemplateId || '').trim();
  if (fromEnv) return fromEnv;
  const fromGrant = state?.subscriptions?.find((row) => String(row.templateId || '').trim())?.templateId;
  return String(fromGrant || '').trim();
}

function isAcceptedGrantStatus(status: string | undefined): boolean {
  const value = String(status || '').toUpperCase();
  return value === 'ACCEPT' || value === 'ACCEPTWITHAUDIO' || value === 'ACCEPTWITHALERT';
}

/** 一次性订阅：当前模板 ACCEPT 且仍有可用次数。 */
export function hasAcceptedSubscription(state?: Pick<MyRemindersState, 'subscriptions'> | null): boolean {
  if (!state?.subscriptions?.length) return false;
  const tmpl = resolveReminderTemplateId(state);
  return state.subscriptions.some((row) => {
    if (!isAcceptedGrantStatus(String(row.grantStatus || ''))) return false;
    if (Number(row.availableCount || 0) <= 0) return false;
    if (!tmpl) return true;
    const rowTmpl = String(row.templateId || '').trim();
    return !rowTmpl || rowTmpl === tmpl;
  });
}

export function subscriptionStatusLabel(state?: Pick<MyRemindersState, 'subscriptions'> | null): string {
  const count = totalAvailableCount(state);
  if (count > 0) return `剩余 ${count} 次`;
  return reminderCopy.unsubscribed;
}

export function mapWxSubscribeStatus(raw: string | undefined): WechatGrantStatus | null {
  const value = String(raw || '').toLowerCase();
  if (value === 'accept' || value === 'acceptwithaudio' || value === 'acceptwithalert') return 'ACCEPT';
  if (value === 'reject') return 'REJECT';
  if (value === 'ban') return 'BAN';
  return null;
}

export function subscribeResultCopy(status: WechatGrantStatus | string): string {
  const value = String(status || '').toUpperCase();
  if (value === 'REJECT' || value === 'BAN') return reminderCopy.rejected;
  if (value === 'ACCEPT' || value === 'ACCEPTWITHAUDIO' || value === 'ACCEPTWITHALERT') {
    return reminderCopy.subscribed;
  }
  return reminderCopy.needSubscribe;
}

export function mapReminderError(error: unknown): string {
  if (!(error instanceof AppError)) return reminderCopy.unavailable;
  if (error.code === 'FORBIDDEN') return reminderCopy.forbidden;
  if (error.code === 'RESOURCE_NOT_FOUND') return reminderCopy.notFound;
  if (error.code === 'VALIDATION_FAILED') {
    const msg = String(error.message || '');
    if (/No template data return|verify the template id exist/i.test(msg)) {
      return '订阅模板无效，请确认公众平台「签到提醒」模板已选用且 ID 与小程序配置一致';
    }
    return error.message || '提醒参数无效';
  }
  if (error.code === 'CONFLICT') return error.message || '请稍后重试';
  if (error.code === 'TIMEOUT' || error.code === 'NETWORK_ERROR') return error.message;
  return error.message || reminderCopy.unavailable;
}

export const reminderService = {
  getMyReminders: () =>
    request<MyRemindersState>({
      path: '/me/reminders',
      showErrorToast: false,
    }),
  updatePreferences: (input: ReminderPreferencesInput) =>
    request<MyRemindersState, ReminderPreferencesInput>({
      path: '/me/reminder-preferences',
      method: 'POST',
      data: input,
      showErrorToast: false,
    }),
  getActivitySettings: (activityId: string) =>
    request<ActivityReminderSettings>({
      path: `/activities/${encodeURIComponent(activityId)}/reminder-settings`,
      showErrorToast: false,
    }),
  updateActivitySettings: (activityId: string, input: ActivityReminderSettings) =>
    request<ActivityReminderSettings, ActivityReminderSettings>({
      path: `/activities/${encodeURIComponent(activityId)}/reminder-settings`,
      method: 'POST',
      data: input,
      showErrorToast: false,
    }),
  getPersonalRule: (activityId: string) =>
    request<PersonalReminderRule | null>({
      path: `/activities/${encodeURIComponent(activityId)}/reminder-rule`,
      showErrorToast: false,
    }),
  putPersonalRule: (activityId: string, input: PersonalReminderRuleInput) =>
    request<PersonalReminderRule, PersonalReminderRuleInput>({
      path: `/activities/${encodeURIComponent(activityId)}/reminder-rule`,
      method: 'PUT',
      data: input,
      showErrorToast: false,
    }),
  deletePersonalRule: (activityId: string) =>
    request<{ ok?: boolean }>({
      path: `/activities/${encodeURIComponent(activityId)}/reminder-rule`,
      method: 'DELETE',
      showErrorToast: false,
    }),
  reportSubscription: (input: WechatSubscriptionReport, key: string) =>
    request<
      { templateId: string; grantStatus: string; availableCount: number },
      WechatSubscriptionReport
    >({
      path: '/notifications/wechat-subscriptions',
      method: 'POST',
      data: input,
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    }),
  /** 诊断：向本人发送一条一次性订阅消息 */
  testSend: (key: string) =>
    request<{ status: string; code: string | null; availableCount: number }>({
      path: '/me/reminders/test-send',
      method: 'POST',
      data: {},
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    }),
};

/** 仅用户点击手势调用：拉起订阅 → 上报 BE */
export async function requestSubscribeAndReport(templateId?: string): Promise<{
  grantStatus: WechatGrantStatus;
  availableCount: number;
  message: string;
}> {
  const tmplId = String(templateId || env.reminderTemplateId || '').trim();
  if (!tmplId) {
    throw new AppError(reminderCopy.templateMissing, 'VALIDATION_FAILED');
  }

  const wxStatus = await new Promise<string>((resolve, reject) => {
    wx.requestSubscribeMessage({
      tmplIds: [tmplId],
      success: (res) => {
        const status = (res as WechatMiniprogram.RequestSubscribeMessageSuccessCallbackResult)[tmplId];
        resolve(String(status || ''));
      },
      fail: (err) => {
        reject(new AppError(err?.errMsg || reminderCopy.needSubscribe, 'VALIDATION_FAILED'));
      },
    });
  });

  const grantStatus = mapWxSubscribeStatus(wxStatus);
  if (!grantStatus) {
    throw new AppError(reminderCopy.needSubscribe, 'VALIDATION_FAILED');
  }

  const key = await newIdempotencyKey('wx-sub');
  const result = await reminderService.reportSubscription(
    { templateId: tmplId, grantStatus },
    key,
  );
  return {
    grantStatus,
    availableCount: Number(result.availableCount || 0),
    message: subscribeResultCopy(grantStatus),
  };
}

/**
 * 业务手势内静默采集额度：弹窗由微信控制；拒绝/失败不打断主流程。
 * 必须在用户 tap 回调中调用（与加入/打卡/签到同一手势）。
 */
export async function harvestSubscribeQuota(templateId?: string): Promise<void> {
  try {
    await requestSubscribeAndReport(templateId);
  } catch {
    // 用户拒绝、模板未配置或非手势上下文：忽略
  }
}
