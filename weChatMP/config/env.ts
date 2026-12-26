import { localApiOverride } from './local-api.override';

export type AppEnvironment = 'development' | 'test' | 'production';

export interface EnvironmentConfig {
  name: AppEnvironment;
  apiBaseUrl: string;
  requestTimeout: number;
  enableDebugLog: boolean;
  /** 打卡提醒一次性订阅模板 ID；空则前端提示「提醒模板未配置」 */
  reminderTemplateId: string;
  /** M7-FE-03 企微客服；空则使用小程序 button open-type=contact */
  customerServiceCorpId: string;
  customerServiceUrl: string;
}

/**
 * 体验版 / 正式版 / 审核环境统一 API。
 * 公众平台「request 合法域名」配置：https://yhdk.yihetiancheng.top
 */
export const SERVER_API_HOST = 'yhdk.yihetiancheng.top';
export const SERVER_API_BASE = `https://${SERVER_API_HOST}/api/v1`;

/**
 * 封面/头像等 downloadFile 合法域名（公众平台「downloadFile 合法域名」）。
 * 与线上 OSS 一致；漏配会导致图片失败，但一般不会导致「推荐圈子网络错误」。
 */
export const WECHAT_DOWNLOAD_LEGAL_HOSTS = [
  'yh-yhdk-wechatpm.oss-cn-hangzhou.aliyuncs.com',
] as const;

/** 公众平台「我的模板」签到提醒（一次性）；注意 hrelaIfE 中间是大写 I，不是小写 l */
const REMINDER_TEMPLATE_ID = '6Ab91SL96FSvMNWSKuQhuUCxhrelaIfE8rfrvDHbC78';

function resolveLocalApiBase(): string {
  const value = String(localApiOverride || '').trim();
  return value ? value.replace(/\/+$/, '') : 'http://127.0.0.1:3000/api/v1';
}

const ENVIRONMENTS: Record<AppEnvironment, EnvironmentConfig> = {
  // 仅明确识别为 develop 时，在 resolveConfig 中使用本机地址。
  development: {
    name: 'development',
    apiBaseUrl: SERVER_API_BASE,
    requestTimeout: 12000,
    enableDebugLog: true,
    reminderTemplateId: REMINDER_TEMPLATE_ID,
    customerServiceCorpId: '',
    customerServiceUrl: '',
  },
  // 上传体验版（envVersion=trial）
  test: {
    name: 'test',
    apiBaseUrl: SERVER_API_BASE,
    requestTimeout: 10000,
    enableDebugLog: true,
    reminderTemplateId: REMINDER_TEMPLATE_ID,
    customerServiceCorpId: '',
    customerServiceUrl: '',
  },
  // 正式版（envVersion=release）+ 审核等未知版本
  production: {
    name: 'production',
    apiBaseUrl: SERVER_API_BASE,
    requestTimeout: 10000,
    enableDebugLog: false,
    reminderTemplateId: REMINDER_TEMPLATE_ID,
    customerServiceCorpId: '',
    customerServiceUrl: '',
  },
};

/**
 * 按微信运行环境自动切换：
 * 仅 develop 使用本机后端；trial / release / 未知 / 异常使用线上后端。
 */
function resolveEnvironment(): AppEnvironment {
  try {
    const { envVersion } = wx.getAccountInfoSync().miniProgram;
    if (envVersion === 'develop') return 'development';
    if (envVersion === 'trial') return 'test';
    return 'production';
  } catch (_error) {
    return 'production';
  }
}

function resolveConfig(): EnvironmentConfig {
  const name = resolveEnvironment();
  const config = ENVIRONMENTS[name];
  return name === 'development' ? { ...config, apiBaseUrl: resolveLocalApiBase() } : config;
}

export const env = resolveConfig();

if (env.enableDebugLog || env.name !== 'development') {
  // eslint-disable-next-line no-console
  console.info('[env]', env.name, env.apiBaseUrl);
}

