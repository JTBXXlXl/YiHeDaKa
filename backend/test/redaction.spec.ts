import { redactSensitiveData, safeRequestPath } from '../src/common/logging/redaction';
import { createLoggerOptions } from '../src/common/logging/logger-options';
import pino from 'pino';
import { Writable } from 'node:stream';

describe('redactSensitiveData', () => {
  it('redacts OSS access keys and STS credentials', () => {
    expect(
      redactSensitiveData({
        AccessKeyId: 'id',
        AccessKeySecret: 'secret',
        SecurityToken: 'token',
        OSS_ACCESS_KEY_ID: 'id',
        OSS_ACCESS_KEY_SECRET: 'secret',
      }),
    ).toEqual({
      AccessKeyId: '[REDACTED]',
      AccessKeySecret: '[REDACTED]',
      SecurityToken: '[REDACTED]',
      OSS_ACCESS_KEY_ID: '[REDACTED]',
      OSS_ACCESS_KEY_SECRET: '[REDACTED]',
    });
  });
  it('递归隐藏令牌、授权 code、密码和完整手机号', () => {
    expect(
      redactSensitiveData({
        code: 'wx-secret-code',
        nested: { accessToken: 'jwt', phoneNumber: '13800138000' },
        note: '联系 13912345678',
      }),
    ).toEqual({
      code: '[REDACTED]',
      nested: { accessToken: '[REDACTED]', phoneNumber: '[REDACTED]' },
      note: '联系 139****5678',
    });
  });

  it('隐藏常见的微信和短信授权码字段名', () => {
    expect(
      redactSensitiveData({
        wxLoginCode: 'wx-secret',
        wechatCode: 'wechat-secret',
        smsCode: 'sms-secret',
        errorCode: 'BAD_REQUEST',
      }),
    ).toEqual({
      wxLoginCode: '[REDACTED]',
      wechatCode: '[REDACTED]',
      smsCode: '[REDACTED]',
      errorCode: 'BAD_REQUEST',
    });
  });

  it('隐藏邀请事件幂等键', () => {
    expect(redactSensitiveData({ idempotencyKey: 'stable-secret-key' })).toEqual({
      idempotencyKey: '[REDACTED]',
    });
  });

  it('不改变普通结构化字段', () => {
    expect(redactSensitiveData({ requestId: 'req_12345678', status: 'ok' })).toEqual({
      requestId: 'req_12345678',
      status: 'ok',
    });
  });

  it('清除 URL 查询参数、签名链接、Bearer、JWT 和异常堆栈', () => {
    const secret = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature';
    const result = redactSensitiveData({
      requestId: 'req_12345678',
      errorCode: 'INTERNAL_ERROR',
      path: '/api/v1/auth/refresh?refreshToken=secret',
      downloadUrl: 'https://cos.example/object?sign=secret',
      message: `Bearer abc123 ${secret} 联系 13800138000`,
      nested: { refreshToken: 'secret', contentText: '用户正文', latitude: 31.123 },
      err: new Error('token=secret'),
    }) as Record<string, unknown>;

    expect(JSON.stringify(result)).not.toMatch(
      /abc123|signature|13800138000|用户正文|31\.123|sign=secret|token=secret/,
    );
    expect(result.errorCode).toBe('INTERNAL_ERROR');
    expect(result.requestId).toBe('req_12345678');
    expect(result.downloadUrl).toBe('https://cos.example/object');
    expect(result.err).toEqual({ name: 'Error' });
    expect(safeRequestPath('/api/v1/files?id=secret#fragment')).toBe('/api/v1/files');
  });

  it('HTTP 日志序列化不记录查询参数或请求正文', () => {
    const pinoHttp = createLoggerOptions('info').pinoHttp as {
      serializers?: { req?: (value: unknown) => unknown };
      formatters?: { log?: (value: Record<string, unknown>) => unknown };
    };
    const reqSerializer = pinoHttp.serializers?.req;
    const logFormatter = pinoHttp.formatters?.log;
    if (!reqSerializer || !logFormatter) throw new Error('缺少安全日志序列化器');

    expect(reqSerializer({ id: 'req_12345678', method: 'GET', url: '/x?code=secret' })).toEqual({
      id: 'req_12345678',
      method: 'GET',
      url: '/x',
    });
    expect(logFormatter({ body: { code: 'secret' }, errorCode: 'INTERNAL_ERROR' })).toEqual({
      body: '[REDACTED]',
      errorCode: 'INTERNAL_ERROR',
    });
  });

  it('隐藏邀请短期素材路径、场景别名和 URL Link', () => {
    const assetId = 'A'.repeat(32);
    expect(safeRequestPath(`/api/v1/invites/assets/${assetId}`)).toBe(
      '/api/v1/invites/assets/[REDACTED]',
    );
    expect(
      redactSensitiveData({
        scene: 'secret-scene',
        urlLink: 'https://wxaurl.cn/secret',
        assetPath: `/api/v1/invites/assets/${assetId}`,
      }),
    ).toEqual({ scene: '[REDACTED]', urlLink: '[REDACTED]', assetPath: '[REDACTED]' });
  });

  it('真实 Pino 输出不包含消息字符串里的手机号和 Bearer', () => {
    const lines: string[] = [];
    const destination = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        lines.push(chunk.toString('utf8'));
        callback();
      },
    });
    const logger = pino(createLoggerOptions('info').pinoHttp as pino.LoggerOptions, destination);
    logger.info(
      {
        path: '/api/v1/auth?code=wx-secret',
        refreshToken: 'token-secret',
        wxLoginCode: 'wx-code-secret',
      },
      'Bearer bearer-secret 联系 13800138000 GET /x?code=wx-secret',
    );
    const output = lines.join('');
    expect(output).not.toMatch(/wx-secret|wx-code-secret|token-secret|bearer-secret|13800138000/);
    expect(output).toContain('138****8000');
    expect(output).toContain('"path":"/api/v1/auth"');
  });
});
