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

/** 上传后的体验版 / 正式版统一走服务器 */
const SERVER_API_BASE = 'https://yhdk.yihetiancheng.top/api/v1';

/** 开发者工具默认本机 API（模拟器） */
const LOCAL_API_BASE = 'http://127.0.0.1:3000/api/v1';

/** 公众平台「我的模板」签到提醒（一次性）；注意 hrelaIfE 中间是大写 I，不是小写 l */
const REMINDER_TEMPLATE_ID = '6Ab91SL96FSvMNWSKuQhuUCxhrelaIfE8rfrvDHbC78';

/**
 * 仅 develop 使用。
 * 拒绝把线上 HTTPS 误填进 localApiOverride，避免真机调试却打到未部署的服务器接口。
 */
function resolveDevApiBase(): string {
  const raw = String(localApiOverride || '').trim();
  if (!raw) return LOCAL_API_BASE;
  if (/^https:\/\//i.test(raw) || /yihetiancheng\.top/i.test(raw)) {
    // eslint-disable-next-line no-console
    console.warn('[env] localApiOverride 指向线上地址，已忽略，改用本机', raw);
    return LOCAL_API_BASE;
  }
  return raw.replace(/\/$/, '');
}

const ENVIRONMENTS: Record<AppEnvironment, EnvironmentConfig> = {
  // 微信开发者工具、开发版真机调试
  development: {
    name: 'development',
    apiBaseUrl: resolveDevApiBase(),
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
  // 正式版（envVersion=release）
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
 * 按微信运行环境自动切换，无需改代码再上传：
 * - develop → 本机后端
 * - trial   → 服务器
 * - release → 服务器
 */
function resolveEnvironment(): AppEnvironment {
  try {
    const { envVersion } = wx.getAccountInfoSync().miniProgram;
    if (envVersion === 'release') return 'production';
    if (envVersion === 'trial') return 'test';
    // develop 及其它未知版本一律本机联调
    return 'development';
  } catch (_error) {
    return 'development';
  }
}

export const env = ENVIRONMENTS[resolveEnvironment()];

if (env.enableDebugLog) {
  // eslint-disable-next-line no-console
  console.info('[env]', env.name, env.apiBaseUrl);
}
