import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../src/config/environment';
import { WechatShareHttpGateway } from '../src/modules/invite/wechat-share.gateway';

const config = {
  get: (key: keyof EnvironmentVariables) =>
    (
      ({
        WECHAT_APP_ID: 'wx_test',
        WECHAT_APP_SECRET: 'secret_test',
        WECHAT_SHARE_ENV_VERSION: 'release',
      }) as Partial<EnvironmentVariables>
    )[key],
} as ConfigService<EnvironmentVariables, true>;
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(32)]);
const requestUrl = (input: string | URL | Request) =>
  typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

describe('M2-BE-05 WeChat share gateway contract', () => {
  const original = global.fetch;
  afterEach(() => {
    global.fetch = original;
  });

  it('generates expiring URL Link and image code with one cached token', async () => {
    const calls: Array<{ url: string; body?: Record<string, unknown> }> = [];
    global.fetch = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: requestUrl(input),
        body:
          typeof init?.body === 'string'
            ? (JSON.parse(init.body) as Record<string, unknown>)
            : undefined,
      });
      if (requestUrl(input).includes('/cgi-bin/token'))
        return Promise.resolve(
          new Response(JSON.stringify({ access_token: 'access_token_123', expires_in: 7200 }), {
            headers: { 'content-type': 'application/json' },
          }),
        );
      if (requestUrl(input).includes('generate_urllink'))
        return Promise.resolve(
          new Response(JSON.stringify({ errcode: 0, url_link: 'https://wxaurl.cn/example' }), {
            headers: { 'content-type': 'application/json' },
          }),
        );
      return Promise.resolve(new Response(png, { headers: { 'content-type': 'image/png' } }));
    }) as typeof fetch;
    const gateway = new WechatShareHttpGateway(config);
    expect(
      await gateway.generateUrlLink(
        'pages/invite/index',
        'c=abc',
        new Date('2026-11-20T00:00:00Z'),
      ),
    ).toBe('https://wxaurl.cn/example');
    expect(await gateway.generateMiniCode('pages/invite/index', 'abcdefghijklmnopqrstuv')).toEqual(
      png,
    );
    expect(calls.filter((call) => call.url.includes('/cgi-bin/token'))).toHaveLength(1);
    expect(calls[1].body).toMatchObject({
      path: 'pages/invite/index',
      query: 'c=abc',
      is_expire: true,
      expire_type: 0,
    });
    expect(calls[2].body).toMatchObject({
      page: 'pages/invite/index',
      scene: 'abcdefghijklmnopqrstuv',
      check_path: true,
    });
  });

  it('develop env skips path check and accepts JPEG mini codes', async () => {
    const developConfig = {
      get: (key: keyof EnvironmentVariables) =>
        (
          ({
            WECHAT_APP_ID: 'wx_test',
            WECHAT_APP_SECRET: 'secret_test',
            WECHAT_SHARE_ENV_VERSION: 'develop',
          }) as Partial<EnvironmentVariables>
        )[key],
    } as ConfigService<EnvironmentVariables, true>;
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32)]);
    let miniBody: Record<string, unknown> | undefined;
    global.fetch = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      if (requestUrl(input).includes('/cgi-bin/token'))
        return Promise.resolve(
          new Response(JSON.stringify({ access_token: 'access_token_123', expires_in: 7200 }), {
            headers: { 'content-type': 'application/json' },
          }),
        );
      if (typeof init?.body === 'string')
        miniBody = JSON.parse(init.body) as Record<string, unknown>;
      return Promise.resolve(new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }));
    }) as typeof fetch;
    expect(
      await new WechatShareHttpGateway(developConfig).generateMiniCode(
        'pages/invite/index',
        'abcdefghijklmnopqrstuv',
      ),
    ).toEqual(jpeg);
    expect(miniBody).toMatchObject({ check_path: false, env_version: 'develop' });
  });

  it.each([
    ['timeout', () => Promise.reject(new Error('timeout')), 'WECHAT_SHARE_UNAVAILABLE'],
    [
      'rate limit',
      () =>
        Promise.resolve(
          new Response(JSON.stringify({ errcode: 45009 }), {
            headers: { 'content-type': 'application/json' },
          }),
        ),
      'WECHAT_SHARE_UNAVAILABLE',
    ],
    [
      'invalid page',
      () =>
        Promise.resolve(
          new Response(JSON.stringify({ errcode: 41030 }), {
            headers: { 'content-type': 'application/json' },
          }),
        ),
      'WECHAT_SHARE_REJECTED',
    ],
    [
      'no online release',
      () =>
        Promise.resolve(
          new Response(JSON.stringify({ errcode: 85079 }), {
            headers: { 'content-type': 'application/json' },
          }),
        ),
      'WECHAT_SHARE_REJECTED',
    ],
  ])('classifies %s without leaking upstream body', async (_name, post, code) => {
    global.fetch = jest.fn((input: string | URL | Request) =>
      requestUrl(input).includes('/cgi-bin/token')
        ? Promise.resolve(
            new Response(JSON.stringify({ access_token: 'access_token_123', expires_in: 7200 }), {
              headers: { 'content-type': 'application/json' },
            }),
          )
        : post(),
    ) as typeof fetch;
    await expect(
      new WechatShareHttpGateway(config).generateUrlLink(
        'pages/invite/index',
        'c=abc',
        new Date('2026-11-20T00:00:00Z'),
      ),
    ).rejects.toMatchObject(
      code === 'WECHAT_SHARE_REJECTED' && _name === 'no online release'
        ? { code, message: '小程序尚未发布正式版，无法生成邀请链接' }
        : { code },
    );
  });

  it('refreshes expired access token once and retries', async () => {
    let tokenCalls = 0;
    let shareCalls = 0;
    global.fetch = jest.fn((input: string | URL | Request) => {
      if (requestUrl(input).includes('/cgi-bin/token')) {
        tokenCalls++;
        return Promise.resolve(
          new Response(
            JSON.stringify({ access_token: `access_token_${tokenCalls}`, expires_in: 7200 }),
            { headers: { 'content-type': 'application/json' } },
          ),
        );
      }
      shareCalls++;
      return Promise.resolve(
        new Response(
          shareCalls === 1
            ? JSON.stringify({ errcode: 40001 })
            : JSON.stringify({ errcode: 0, url_link: 'https://wxaurl.cn/retry' }),
          { headers: { 'content-type': 'application/json' } },
        ),
      );
    }) as typeof fetch;
    expect(
      await new WechatShareHttpGateway(config).generateUrlLink(
        'pages/invite/index',
        'c=abc',
        new Date('2026-11-20T00:00:00Z'),
      ),
    ).toBe('https://wxaurl.cn/retry');
    expect(tokenCalls).toBe(2);
    expect(shareCalls).toBe(2);
  });
});
