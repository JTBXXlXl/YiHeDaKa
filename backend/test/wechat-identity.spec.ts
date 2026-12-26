import { ConfigService } from '@nestjs/config';
import { WechatIdentityService } from '../src/modules/auth/wechat-identity.service';
import { AppException } from '../src/common/errors/app.exception';

describe('微信 code 交换', () => {
  const originalFetch = global.fetch;
  const values: Record<string, string> = {
    NODE_ENV: 'development',
    WECHAT_APP_ID: 'test-appid',
    WECHAT_APP_SECRET: 'test-secret',
  };
  const config = { get: (key: string) => values[key] };
  const service = new WechatIdentityService(config as ConfigService<never, true>);

  afterEach(() => {
    global.fetch = originalFetch;
    values.NODE_ENV = 'development';
    values.WECHAT_APP_ID = 'test-appid';
    values.WECHAT_APP_SECRET = 'test-secret';
  });

  it('非生产环境在已配置凭证时仍接受 local 联调 code', async () => {
    global.fetch = jest.fn() as typeof fetch;
    await expect(service.exchange('local:owner.abc12345')).resolves.toEqual({
      openid: 'local_owner',
    });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('生产环境拒绝 local 联调 code', async () => {
    values.NODE_ENV = 'production';
    global.fetch = jest.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ errcode: 40029, errmsg: 'invalid code' }), { status: 200 }),
      ),
    ) as typeof fetch;
    await expect(service.exchange('local:owner.abc12345')).rejects.toMatchObject({
      code: 'WECHAT_CODE_INVALID',
    });
  });

  it('接受合法身份，只调用官方接口且不把 session_key 传给客户端', async () => {
    let requestedUrl = '';
    global.fetch = jest.fn((input: string | URL | Request) => {
      requestedUrl = input instanceof Request ? input.url : input.toString();
      return Promise.resolve(
        new Response(
          JSON.stringify({
            openid: 'wx_user_123',
            unionid: 'wx_union_123',
            session_key: 'secret',
          }),
          { status: 200 },
        ),
      );
    }) as typeof fetch;
    await expect(service.exchange('abc_123')).resolves.toEqual({
      openid: 'wx_user_123',
      unionid: 'wx_union_123',
    });
    const url = new URL(requestedUrl);
    expect(url.origin).toBe('https://api.weixin.qq.com');
    expect(url.searchParams.get('grant_type')).toBe('authorization_code');
    expect(url.searchParams.get('js_code')).toBe('abc_123');
  });

  it.each([
    [{ errcode: 40029, errmsg: 'invalid code' }, 'WECHAT_CODE_INVALID', 401],
    [{ errcode: 40163, errmsg: 'code been used' }, 'WECHAT_CODE_INVALID', 401],
    [{ errcode: -1, errmsg: 'system busy' }, 'WECHAT_LOGIN_UNAVAILABLE', 503],
    [{ errcode: 40013, errmsg: 'invalid appid' }, 'WECHAT_LOGIN_UNAVAILABLE', 503],
    [{ errcode: 40125, errmsg: 'invalid appsecret' }, 'WECHAT_LOGIN_UNAVAILABLE', 503],
    [{ errcode: 45011, errmsg: 'api minute-quota reach limit' }, 'WECHAT_LOGIN_UNAVAILABLE', 503],
    [{ errcode: 40226, errmsg: 'high risk user' }, 'WECHAT_LOGIN_UNAVAILABLE', 503],
    [{ errcode: 40001, errmsg: 'invalid credential' }, 'WECHAT_LOGIN_UNAVAILABLE', 503],
    [{ openid: '', session_key: 'key' }, 'WECHAT_LOGIN_UNAVAILABLE', 503],
    [{ openid: 'valid' }, 'WECHAT_LOGIN_UNAVAILABLE', 503],
    [{ openid: 'valid', unionid: 123 }, 'WECHAT_LOGIN_UNAVAILABLE', 503],
  ] as const)('maps abnormal response %j to %s', async (payload, code, status) => {
    global.fetch = jest.fn(() =>
      Promise.resolve(new Response(JSON.stringify(payload), { status: 200 })),
    ) as typeof fetch;
    try {
      await service.exchange('abc_123');
      throw new Error('expected exchange to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(AppException);
      expect((error as AppException).code).toBe(code);
      expect((error as AppException).getStatus()).toBe(status);
    }
  });

  it('maps network failure to unavailable without exposing the code', async () => {
    global.fetch = jest.fn(() =>
      Promise.reject(new Error('private provider detail')),
    ) as typeof fetch;
    await expect(service.exchange('abc_123')).rejects.toMatchObject({
      code: 'WECHAT_LOGIN_UNAVAILABLE',
    });
  });
});
