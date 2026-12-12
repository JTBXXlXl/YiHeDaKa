import { parseCorsOrigins, validateEnvironment } from '../src/config/environment';

const minimumEnvironment = {
  DATABASE_URL: 'postgresql://user:password@localhost:5432/easyhe?schema=public',
  REDIS_HOST: 'localhost',
};

describe('environment', () => {
  it('注入稳定默认值并转换数字', () => {
    const environment = validateEnvironment({ ...minimumEnvironment, API_PORT: '3100' });
    expect(environment.API_PORT).toBe(3100);
    expect(environment.APP_TIMEZONE).toBe('Asia/Shanghai');
    expect(environment.OUTBOX_MAX_ATTEMPTS).toBe(5);
    expect(environment.HTTP_IP_RATE_LIMIT_PER_MINUTE).toBe(30000);
    expect(environment.UPLOAD_MAX_AUDIO_MB).toBe(10);
  });

  it('bounds the shared-IP safety ceiling', () => {
    expect(
      validateEnvironment({ ...minimumEnvironment, HTTP_IP_RATE_LIMIT_PER_MINUTE: 6000 })
        .HTTP_IP_RATE_LIMIT_PER_MINUTE,
    ).toBe(6000);
    expect(() =>
      validateEnvironment({ ...minimumEnvironment, HTTP_IP_RATE_LIMIT_PER_MINUTE: 101 }),
    ).toThrow('环境变量校验失败');
  });

  it('音频上传上限只可配置为 1–10 MiB', () => {
    expect(
      validateEnvironment({ ...minimumEnvironment, UPLOAD_MAX_AUDIO_MB: 5 }).UPLOAD_MAX_AUDIO_MB,
    ).toBe(5);
    expect(() => validateEnvironment({ ...minimumEnvironment, UPLOAD_MAX_AUDIO_MB: 11 })).toThrow(
      '环境变量校验失败',
    );
  });

  it('缺少关键依赖配置时快速失败', () => {
    expect(() => validateEnvironment({ REDIS_HOST: 'localhost' })).toThrow('环境变量校验失败');
  });

  it('生产环境必须配置动态签到签名密钥', () => {
    expect(() =>
      validateEnvironment({
        ...minimumEnvironment,
        NODE_ENV: 'production',
        WECHAT_CONTENT_SAFETY_MODE: 'live',
        WECHAT_CALLBACK_TOKEN: 'test-token',
        WECHAT_ENCODING_AES_KEY: Buffer.alloc(32).toString('base64').slice(0, 43),
        WECHAT_APP_ID: 'app',
        WECHAT_APP_SECRET: 'secret',
        AUTH_TOKEN_PEPPER: 'a'.repeat(32),
        PHONE_HASH_PEPPER: 'p'.repeat(32),
        PHONE_ENCRYPTION_KEY: Buffer.alloc(32).toString('base64'),
        SIGNIN_QR_SECRET: '',
      }),
    ).toThrow('生产环境必须配置');
  });

  it('允许生产环境使用服务器私有本地存储', () => {
    const environment = validateEnvironment({
      ...minimumEnvironment,
      NODE_ENV: 'production',
      WECHAT_CONTENT_SAFETY_MODE: 'live',
      WECHAT_CALLBACK_TOKEN: 'test-token',
      WECHAT_ENCODING_AES_KEY: Buffer.alloc(32).toString('base64').slice(0, 43),
      WECHAT_APP_ID: 'app',
      WECHAT_APP_SECRET: 'secret',
      AUTH_TOKEN_PEPPER: 'a'.repeat(32),
      PHONE_HASH_PEPPER: 'p'.repeat(32),
      PHONE_ENCRYPTION_KEY: Buffer.alloc(32).toString('base64'),
      CONTENT_SAFETY_DRAFT_KEY: Buffer.alloc(32).toString('base64'),
      SIGNIN_QR_SECRET: 's'.repeat(32),
      COS_MODE: 'local',
      LOCAL_STORAGE_ROOT: 'storage',
    });
    expect(environment.COS_MODE).toBe('local');
  });

  it('生产环境缺少失败修改稿密钥时拒绝启动', () => {
    expect(() =>
      validateEnvironment({
        ...minimumEnvironment,
        NODE_ENV: 'production',
        WECHAT_CONTENT_SAFETY_MODE: 'live',
        WECHAT_CALLBACK_TOKEN: 'test-token',
        WECHAT_ENCODING_AES_KEY: Buffer.alloc(32).toString('base64').slice(0, 43),
        WECHAT_APP_ID: 'app',
        WECHAT_APP_SECRET: 'secret',
        AUTH_TOKEN_PEPPER: 'a'.repeat(32),
        PHONE_HASH_PEPPER: 'p'.repeat(32),
        PHONE_ENCRYPTION_KEY: Buffer.alloc(32).toString('base64'),
        SIGNIN_QR_SECRET: 's'.repeat(32),
      }),
    ).toThrow('内容安全修改稿加密密钥');
  });

  it('生产环境缺少或过短的微信回调 Token 时拒绝启动', () => {
    const base = {
      ...minimumEnvironment,
      NODE_ENV: 'production',
      WECHAT_CONTENT_SAFETY_MODE: 'live',
      WECHAT_ENCODING_AES_KEY: Buffer.alloc(32).toString('base64').slice(0, 43),
      WECHAT_APP_ID: 'app',
      WECHAT_APP_SECRET: 'secret',
      AUTH_TOKEN_PEPPER: 'a'.repeat(32),
      PHONE_HASH_PEPPER: 'p'.repeat(32),
      PHONE_ENCRYPTION_KEY: Buffer.alloc(32).toString('base64'),
      CONTENT_SAFETY_DRAFT_KEY: Buffer.alloc(32).toString('base64'),
      SIGNIN_QR_SECRET: 's'.repeat(32),
    };
    expect(() => validateEnvironment({ ...base, WECHAT_CALLBACK_TOKEN: '' })).toThrow(
      '微信消息推送 Token 和 EncodingAESKey',
    );
    expect(() => validateEnvironment({ ...base, WECHAT_CALLBACK_TOKEN: 'short' })).toThrow(
      '微信消息推送 Token 和 EncodingAESKey',
    );
  });

  it('生产环境 EncodingAESKey 非 43 位合法字符时拒绝启动', () => {
    expect(() =>
      validateEnvironment({
        ...minimumEnvironment,
        NODE_ENV: 'production',
        WECHAT_CONTENT_SAFETY_MODE: 'live',
        WECHAT_CALLBACK_TOKEN: 'test-token',
        WECHAT_ENCODING_AES_KEY: 'not-a-valid-encoding-aes-key',
        WECHAT_APP_ID: 'app',
        WECHAT_APP_SECRET: 'secret',
        AUTH_TOKEN_PEPPER: 'a'.repeat(32),
        PHONE_HASH_PEPPER: 'p'.repeat(32),
        PHONE_ENCRYPTION_KEY: Buffer.alloc(32).toString('base64'),
        CONTENT_SAFETY_DRAFT_KEY: Buffer.alloc(32).toString('base64'),
        SIGNIN_QR_SECRET: 's'.repeat(32),
      }),
    ).toThrow('微信消息推送 Token 和 EncodingAESKey');
  });

  it('本地存储目录必须留在项目内', () => {
    expect(validateEnvironment(minimumEnvironment).LOCAL_STORAGE_ROOT).toBe('storage');
    expect(() =>
      validateEnvironment({ ...minimumEnvironment, LOCAL_STORAGE_ROOT: '../outside' }),
    ).toThrow();
    expect(() =>
      validateEnvironment({ ...minimumEnvironment, LOCAL_STORAGE_ROOT: 'storage/../../outside' }),
    ).toThrow();
    expect(() =>
      validateEnvironment({ ...minimumEnvironment, LOCAL_STORAGE_ROOT: 'C:/outside' }),
    ).toThrow();
  });

  it('规范化逗号分隔的 CORS 白名单', () => {
    expect(parseCorsOrigins('https://a.example, https://b.example,')).toEqual([
      'https://a.example',
      'https://b.example',
    ]);
  });
});
