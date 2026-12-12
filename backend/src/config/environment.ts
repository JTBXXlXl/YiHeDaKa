import Joi from 'joi';

export interface EnvironmentVariables {
  NODE_ENV: 'development' | 'test' | 'production';
  APP_NAME: string;
  APP_HOST: string;
  API_PORT: number;
  APP_TIMEZONE: string;
  /** 公网 API 基址，如 https://yhdk.yihetiancheng.top/api/v1；运维/文档口径，可选 */
  PUBLIC_API_BASE_URL: string;
  API_CORS_ORIGINS: string;
  LOG_LEVEL: string;
  SLOW_QUERY_THRESHOLD_MS: number;
  DATABASE_URL: string;
  REDIS_HOST: string;
  REDIS_PORT: number;
  REDIS_PASSWORD: string;
  REDIS_DB: number;
  QUEUE_PREFIX: string;
  /** Coarse shared-IP ceiling; authenticated sessions also have their own limit. */
  HTTP_IP_RATE_LIMIT_PER_MINUTE: number;
  SIGNIN_QR_SECRET: string;
  OUTBOX_POLL_INTERVAL_MS: number;
  OUTBOX_BATCH_SIZE: number;
  OUTBOX_LOCK_TIMEOUT_MS: number;
  OUTBOX_MAX_ATTEMPTS: number;
  WECHAT_APP_ID: string;
  WECHAT_APP_SECRET: string;
  /** off=暂未接入；sandbox=本地模拟通过；live=微信内容安全 2.0 */
  WECHAT_CONTENT_SAFETY_MODE: 'off' | 'sandbox' | 'live';
  WECHAT_CALLBACK_TOKEN: string;
  WECHAT_ENCODING_AES_KEY: string;
  WECHAT_REMINDER_TEMPLATE_ID: string;
  /** unavailable=默认失败；sandbox=本机伪发送并写证据；live=微信 subscribeMessage.send */
  WECHAT_NOTIFICATION_MODE: 'unavailable' | 'sandbox' | 'live';
  /** sandbox 投递证据 NDJSON 路径；空则默认 storage/notification-sandbox/deliveries.ndjson */
  WECHAT_NOTIFICATION_SANDBOX_LOG: string;
  INVITE_PAGE_PATH: string;
  SIGNIN_PAGE_PATH: string;
  WECHAT_SHARE_ENV_VERSION: 'release' | 'trial' | 'develop';
  AUTH_TOKEN_PEPPER: string;
  PHONE_HASH_PEPPER: string;
  /** 轮换窗：旧 pepper，仅用于 hash 查重；重哈希后清空 */
  PHONE_HASH_PEPPER_PREVIOUS: string;
  PHONE_ENCRYPTION_KEY: string;
  /** 轮换窗：旧 AES 钥（32 字节 Base64），仅解密；重加密后清空 */
  PHONE_ENCRYPTION_KEY_PREVIOUS: string;
  CONTENT_SAFETY_DRAFT_KEY: string;
  CONTENT_SAFETY_DRAFT_KEY_PREVIOUS: string;
  COS_MODE: 'local' | 'cos' | 'oss';
  OSS_BUCKET: string;
  OSS_REGION: string;
  OSS_ACCESS_KEY_ID: string;
  OSS_ACCESS_KEY_SECRET: string;
  OSS_STS_ROLE_ARN: string;
  LOCAL_STORAGE_ROOT: string;
  COS_BUCKET: string;
  COS_REGION: string;
  COS_SECRET_ID: string;
  COS_SECRET_KEY: string;
  UPLOAD_MAX_IMAGE_MB: number;
  UPLOAD_MAX_FILE_MB: number;
  UPLOAD_MAX_IMAGE_COUNT: number;
  UPLOAD_MAX_FILE_COUNT: number;
  UPLOAD_MAX_TOTAL_MB: number;
  UPLOAD_MAX_VIDEO_MB: number;
  UPLOAD_MAX_VIDEO_DURATION_SEC: number;
  UPLOAD_MAX_AUDIO_MB: number;
  /** LibreOffice binary for DOC/DOCX → PDF; empty disables Office preview. */
  LIBREOFFICE_BIN: string;
}

const schema = Joi.object<EnvironmentVariables>({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),
  APP_NAME: Joi.string().trim().default('easyhe-backend'),
  APP_HOST: Joi.string().default('0.0.0.0'),
  API_PORT: Joi.number().port().default(3000),
  APP_TIMEZONE: Joi.string().default('Asia/Shanghai'),
  PUBLIC_API_BASE_URL: Joi.string()
    .uri({ scheme: ['http', 'https'] })
    .allow('')
    .default(''),
  API_CORS_ORIGINS: Joi.string().allow('').default(''),
  LOG_LEVEL: Joi.string().valid('fatal', 'error', 'warn', 'info', 'debug', 'trace').default('info'),
  SLOW_QUERY_THRESHOLD_MS: Joi.number().integer().min(1).default(500),
  DATABASE_URL: Joi.string()
    .uri({ scheme: ['postgresql', 'postgres'] })
    .required(),
  REDIS_HOST: Joi.string().required(),
  REDIS_PORT: Joi.number().port().default(6379),
  REDIS_PASSWORD: Joi.string().allow('').default(''),
  REDIS_DB: Joi.number().integer().min(0).default(0),
  QUEUE_PREFIX: Joi.string()
    .pattern(/^[a-zA-Z0-9_-]+$/)
    .default('easyhe'),
  HTTP_IP_RATE_LIMIT_PER_MINUTE: Joi.number().integer().min(120).max(100000).default(30000),
  SIGNIN_QR_SECRET: Joi.string().allow('').min(32).default(''),
  OUTBOX_POLL_INTERVAL_MS: Joi.number().integer().min(100).default(1000),
  OUTBOX_BATCH_SIZE: Joi.number().integer().min(1).max(500).default(50),
  OUTBOX_LOCK_TIMEOUT_MS: Joi.number().integer().min(1000).default(60000),
  OUTBOX_MAX_ATTEMPTS: Joi.number().integer().min(1).max(20).default(5),
  WECHAT_APP_ID: Joi.string().allow('').default(''),
  WECHAT_APP_SECRET: Joi.string().allow('').default(''),
  WECHAT_CONTENT_SAFETY_MODE: Joi.string().valid('off', 'sandbox', 'live').default('off'),
  WECHAT_CALLBACK_TOKEN: Joi.string().allow('').default(''),
  WECHAT_ENCODING_AES_KEY: Joi.string().allow('').default(''),
  WECHAT_REMINDER_TEMPLATE_ID: Joi.string().allow('').max(100).default(''),
  WECHAT_NOTIFICATION_MODE: Joi.string()
    .valid('unavailable', 'sandbox', 'live')
    .default('unavailable'),
  WECHAT_NOTIFICATION_SANDBOX_LOG: Joi.string().allow('').default(''),
  INVITE_PAGE_PATH: Joi.string()
    .pattern(/^pages\/[A-Za-z0-9_/-]{1,120}$/)
    .default('pages/invite/index'),
  SIGNIN_PAGE_PATH: Joi.string()
    .pattern(/^pages\/[A-Za-z0-9_/-]{1,120}$/)
    .default('pages/signin-join/index'),
  WECHAT_SHARE_ENV_VERSION: Joi.string().valid('release', 'trial', 'develop').default('release'),
  AUTH_TOKEN_PEPPER: Joi.string().allow('').min(32).default(''),
  PHONE_HASH_PEPPER: Joi.string().allow('').min(32).default(''),
  PHONE_HASH_PEPPER_PREVIOUS: Joi.string().allow('').min(32).default(''),
  PHONE_ENCRYPTION_KEY: Joi.string().allow('').base64().default(''),
  PHONE_ENCRYPTION_KEY_PREVIOUS: Joi.string().allow('').base64().default(''),
  CONTENT_SAFETY_DRAFT_KEY: Joi.string().allow('').base64().default(''),
  CONTENT_SAFETY_DRAFT_KEY_PREVIOUS: Joi.string().allow('').base64().default(''),
  COS_MODE: Joi.string().valid('local', 'cos', 'oss').default('local'),
  OSS_BUCKET: Joi.string().allow('').default(''),
  OSS_REGION: Joi.string().default('oss-cn-hangzhou'),
  OSS_ACCESS_KEY_ID: Joi.string().allow('').default(''),
  OSS_ACCESS_KEY_SECRET: Joi.string().allow('').default(''),
  OSS_STS_ROLE_ARN: Joi.string().allow('').default(''),
  LOCAL_STORAGE_ROOT: Joi.string()
    .pattern(/^(?!\.\.?[\\/])(?![A-Za-z]:)(?![\\/])[A-Za-z0-9_./-]+$/)
    .default('storage'),
  COS_BUCKET: Joi.string().allow('').default(''),
  COS_REGION: Joi.string().allow('').default(''),
  COS_SECRET_ID: Joi.string().allow('').default(''),
  COS_SECRET_KEY: Joi.string().allow('').default(''),
  UPLOAD_MAX_IMAGE_MB: Joi.number().integer().min(1).max(50).default(10),
  UPLOAD_MAX_FILE_MB: Joi.number().integer().min(1).max(100).default(50),
  UPLOAD_MAX_IMAGE_COUNT: Joi.number().integer().min(1).max(20).default(9),
  UPLOAD_MAX_FILE_COUNT: Joi.number().integer().min(1).max(20).default(5),
  UPLOAD_MAX_TOTAL_MB: Joi.number().integer().min(1).max(200).default(100),
  UPLOAD_MAX_VIDEO_MB: Joi.number().integer().min(1).max(100).default(100),
  UPLOAD_MAX_VIDEO_DURATION_SEC: Joi.number().integer().min(1).max(300).default(300),
  UPLOAD_MAX_AUDIO_MB: Joi.number().integer().min(1).max(10).default(10),
  LIBREOFFICE_BIN: Joi.string().allow('').default('soffice'),
}).unknown(true);

export function validateEnvironment(config: Record<string, unknown>): EnvironmentVariables {
  const result = schema.validate(config, {
    abortEarly: false,
    convert: true,
  });

  if (result.error) {
    throw new Error(`环境变量校验失败: ${result.error.message}`);
  }

  if (
    result.value.NODE_ENV === 'production' &&
    result.value.WECHAT_CONTENT_SAFETY_MODE !== 'live'
  ) {
    throw new Error('生产环境必须启用微信内容安全 live 模式');
  }

  if (
    result.value.NODE_ENV === 'production' &&
    (result.value.WECHAT_CALLBACK_TOKEN.length < 8 ||
      !/^[A-Za-z0-9+/]{43}$/.test(result.value.WECHAT_ENCODING_AES_KEY))
  ) {
    throw new Error('生产环境必须配置微信消息推送 Token 和 EncodingAESKey');
  }

  if (result.value.LOCAL_STORAGE_ROOT.split(/[\\/]/).some((segment: string) => segment === '..'))
    throw new Error('LOCAL_STORAGE_ROOT 必须位于项目目录内');

  if (
    result.value.NODE_ENV === 'production' &&
    (!result.value.WECHAT_APP_ID ||
      !result.value.WECHAT_APP_SECRET ||
      !result.value.AUTH_TOKEN_PEPPER ||
      !result.value.PHONE_HASH_PEPPER ||
      !result.value.SIGNIN_QR_SECRET ||
      Buffer.from(result.value.PHONE_ENCRYPTION_KEY, 'base64').length !== 32)
  ) {
    throw new Error('生产环境必须配置微信凭证、token pepper 和手机号加密密钥');
  }

  if (
    result.value.NODE_ENV === 'production' &&
    Buffer.from(result.value.CONTENT_SAFETY_DRAFT_KEY, 'base64').length !== 32
  ) {
    throw new Error('生产环境必须配置 32 字节内容安全修改稿加密密钥');
  }

  if (
    result.value.COS_MODE === 'cos' &&
    (!/^[a-z0-9-]+-\d+$/.test(result.value.COS_BUCKET) ||
      !/^ap-[a-z0-9-]+$/.test(result.value.COS_REGION) ||
      !result.value.COS_SECRET_ID ||
      !result.value.COS_SECRET_KEY)
  ) {
    throw new Error('COS 模式需要有效的私有桶、地域和访问凭证');
  }

  if (
    result.value.COS_MODE === 'oss' &&
    (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(result.value.OSS_BUCKET) ||
      !/^oss-cn-[a-z0-9-]+$/.test(result.value.OSS_REGION) ||
      !result.value.OSS_ACCESS_KEY_ID ||
      !result.value.OSS_ACCESS_KEY_SECRET ||
      !/^acs:ram::\d+:role\/[a-zA-Z0-9@._/-]+$/.test(result.value.OSS_STS_ROLE_ARN))
  ) {
    throw new Error('OSS 模式需要有效的私有桶、地域、访问凭证和 RAM 角色 ARN（不能使用 user ARN）');
  }

  return result.value;
}

export function parseCorsOrigins(value: string): string[] {
  return value
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}
