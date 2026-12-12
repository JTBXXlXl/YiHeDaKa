import { env } from '../config/env';
import { getLastFailedRequestId } from './http';

/** 与 M7-PM-02 R2 反馈类型对齐，供客服选题 */
export type SupportTopic =
  | 'BUG'
  | 'ACCOUNT'
  | 'CHECKIN_UPLOAD'
  | 'REMINDER_NOTIFY'
  | 'PRIVACY_SAFETY'
  | 'OTHER';

export interface SupportTopicOption {
  value: SupportTopic;
  label: string;
}

export interface CustomerServiceContext {
  topic: SupportTopic;
  path: string;
  activityId: string;
  groupId: string;
  requestId: string;
  env: string;
  sdk: string;
}

export const SUPPORT_TOPICS: SupportTopicOption[] = [
  { value: 'CHECKIN_UPLOAD', label: '打卡与上传' },
  { value: 'BUG', label: '功能异常' },
  { value: 'ACCOUNT', label: '账号与登录' },
  { value: 'REMINDER_NOTIFY', label: '提醒与通知' },
  { value: 'PRIVACY_SAFETY', label: '隐私与安全' },
  { value: 'OTHER', label: '其他建议' },
];

export const customerServiceCopy = {
  title: '联系客服',
  lead: '进入会话前，可确认将附带的非敏感上下文；不会自动发送打卡正文、手机号或精确位置。',
  topicLabel: '问题类型',
  previewLabel: '将附带的上下文',
  clearAll: '清空',
  openContact: '进入微信客服',
  emptyHint: '未附带额外上下文，仍可咨询。',
  forbiddenHint: '不会发送：打卡正文、评论、精确位置、完整手机号、登录凭证。',
} as const;

const SENSITIVE_KEY = /phone|token|openid|lat|lng|longitude|latitude|content|body|audio|image|secret/i;
const SESSION_FROM_MAX = 1000;

function readSdkVersion(): string {
  try {
    const info = wx.getAppBaseInfo ? wx.getAppBaseInfo() : wx.getSystemInfoSync();
    return String((info as { SDKVersion?: string }).SDKVersion || '').slice(0, 20);
  } catch {
    return '';
  }
}

function readCurrentPath(): string {
  try {
    const pages = getCurrentPages();
    const current = pages[pages.length - 1] as { route?: string } | undefined;
    const route = String(current?.route || '').trim();
    return route ? `/${route}` : '';
  } catch {
    return '';
  }
}

export function createDefaultSupportContext(input?: {
  topic?: SupportTopic;
  path?: string;
  activityId?: string;
  groupId?: string;
  requestId?: string;
}): CustomerServiceContext {
  return {
    topic: input?.topic || 'BUG',
    path: String(input?.path || readCurrentPath()).slice(0, 120),
    activityId: String(input?.activityId || '').trim().slice(0, 40),
    groupId: String(input?.groupId || '').trim().slice(0, 40),
    requestId: String(input?.requestId || getLastFailedRequestId()).trim().slice(0, 80),
    env: env.name,
    sdk: readSdkVersion(),
  };
}

/** 仅保留白名单字段；剔除敏感键名 */
export function sanitizeSupportContext(
  raw: Partial<CustomerServiceContext> = {},
): CustomerServiceContext {
  const base = createDefaultSupportContext();
  const next: CustomerServiceContext = {
    topic: (SUPPORT_TOPICS.some((row) => row.value === raw.topic) ? raw.topic : base.topic) as SupportTopic,
    path: String(raw.path ?? base.path).slice(0, 120),
    activityId: String(raw.activityId ?? '').trim().slice(0, 40),
    groupId: String(raw.groupId ?? '').trim().slice(0, 40),
    requestId: String(raw.requestId ?? '').trim().slice(0, 80),
    env: String(raw.env ?? env.name).slice(0, 20),
    sdk: String(raw.sdk ?? '').slice(0, 20),
  };
  Object.keys(raw as object).forEach((key) => {
    if (SENSITIVE_KEY.test(key)) {
      // 显式丢弃敏感键
    }
  });
  return next;
}

export function supportContextPreviewRows(ctx: CustomerServiceContext): Array<{ key: string; label: string; value: string }> {
  return [
    { key: 'topic', label: '问题类型', value: SUPPORT_TOPICS.find((row) => row.value === ctx.topic)?.label || ctx.topic },
    { key: 'activityId', label: '活动 ID', value: ctx.activityId || '—' },
    { key: 'groupId', label: '圈子 ID', value: ctx.groupId || '—' },
    { key: 'requestId', label: '最近失败请求', value: ctx.requestId || '—' },
    { key: 'env', label: '环境', value: ctx.env || '—' },
    { key: 'sdk', label: '基础库', value: ctx.sdk || '—' },
  ];
}

export function buildSessionFrom(ctx: CustomerServiceContext): string {
  const payload: Record<string, string> = { t: ctx.topic };
  // 客服附带上下文不携带页面地址
  if (ctx.activityId) payload.a = ctx.activityId;
  if (ctx.groupId) payload.g = ctx.groupId;
  if (ctx.requestId) payload.r = ctx.requestId;
  if (ctx.env) payload.e = ctx.env;
  if (ctx.sdk) payload.s = ctx.sdk;
  let text = JSON.stringify(payload);
  if (text.length > SESSION_FROM_MAX) {
    delete payload.s;
    text = JSON.stringify(payload);
  }
  if (text.length > SESSION_FROM_MAX) text = text.slice(0, SESSION_FROM_MAX);
  return text;
}

export function sessionFromContainsSensitive(sessionFrom: string): boolean {
  return SENSITIVE_KEY.test(sessionFrom);
}

export function hasEnterpriseCustomerService(): boolean {
  return Boolean(String(env.customerServiceCorpId || '').trim() && String(env.customerServiceUrl || '').trim());
}

export function openEnterpriseCustomerService(sessionFrom: string): Promise<void> {
  const corpId = String(env.customerServiceCorpId || '').trim();
  const url = String(env.customerServiceUrl || '').trim();
  if (!corpId || !url) return Promise.reject(new Error('未配置企业微信客服'));
  return new Promise((resolve, reject) => {
    wx.openCustomerServiceChat({
      corpId,
      extInfo: { url },
      showMessageCard: false,
      sendMessageTitle: 'EasyHe 咨询',
      sendMessagePath: '/pages/help/index',
      success: () => resolve(),
      fail: (error) => reject(error),
    });
    // sessionFrom 无法直接传给企微 API；仍写入本地日志字段由页面展示确认
    void sessionFrom;
  });
}
