import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../src/config/environment';
import type { PrismaService } from '../src/database/prisma.service';
import { NotificationGateway } from '../src/modules/notification/notification.gateway';

describe('P0-07 live notification response safety', () => {
  const originalFetch = global.fetch;
  const originalMode = process.env.WECHAT_NOTIFICATION_MODE;
  const config = {
    get: (key: string) =>
      ({
        WECHAT_APP_ID: 'test-app',
        WECHAT_APP_SECRET: 'test-secret',
        WECHAT_SHARE_ENV_VERSION: 'release',
      })[key],
  } as unknown as ConfigService<EnvironmentVariables, true>;
  const db = {
    user: { findUnique: jest.fn().mockResolvedValue({ openid: 'test-openid' }) },
    activity: {
      findUnique: jest.fn().mockResolvedValue({
        title: 'task',
        timezone: 'Asia/Shanghai',
        owner: { nickname: 'owner' },
      }),
    },
  } as unknown as PrismaService;
  const input = {
    userId: 'user',
    activityId: 'activity',
    businessDate: '2026-12-21',
    templateId: 'template',
  };
  let warn: jest.SpyInstance;

  beforeEach(() => {
    process.env.WECHAT_NOTIFICATION_MODE = 'live';
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    global.fetch = originalFetch;
    warn.mockRestore();
    if (originalMode === undefined) delete process.env.WECHAT_NOTIFICATION_MODE;
    else process.env.WECHAT_NOTIFICATION_MODE = originalMode;
  });

  function replies(body: string, status = 200) {
    global.fetch = jest.fn((url: string | URL | Request) =>
      Promise.resolve(
        (typeof url === 'string' ? url : url instanceof URL ? url.toString() : url.url).includes(
          '/cgi-bin/token',
        )
          ? new Response(JSON.stringify({ access_token: 'test-access-token', expires_in: 7200 }))
          : new Response(body, { status }),
      ),
    ) as typeof fetch;
  }
  const invalid = [undefined, null, false, '0', '43101', '', {}, [], 0.5, Number.NaN, Infinity];
  for (const method of ['send', 'sendProbe'] as const) {
    it.each(invalid.map((value) => [value]))(
      `${method} rejects a missing/mistyped errcode (%p)`,
      async (errcode) => {
        replies(JSON.stringify({ errcode }));
        const gateway = new NotificationGateway(config, db);
        await expect(gateway[method](input)).resolves.toEqual({
          kind: 'UNKNOWN',
          code: 'WECHAT_RESPONSE_INVALID',
        });
      },
    );
    it(`${method} accepts only an explicit numeric zero`, async () => {
      replies('{"errcode":0,"errmsg":"ok"}');
      await expect(new NotificationGateway(config, db)[method](input)).resolves.toEqual({
        kind: 'SENT',
      });
    });
  }
  it.each([43101, 43107, 47003, 40037, 40003])(
    'keeps confirmed failure %i distinct from UNKNOWN',
    async (errcode) => {
      replies(JSON.stringify({ errcode }));
      await expect(new NotificationGateway(config, db).send(input)).resolves.toEqual({
        kind: 'FAILED',
        code: `WECHAT_${errcode}`,
      });
    },
  );
  it.each([-1, 45009, 45011])(
    'keeps retryable failure %i distinct from success',
    async (errcode) => {
      replies(JSON.stringify({ errcode }));
      await expect(new NotificationGateway(config, db).send(input)).resolves.toEqual({
        kind: 'RETRY',
        code: `WECHAT_${errcode}`,
      });
    },
  );
  it.each([
    '',
    '<html>private response</html>',
    '{"errcode":',
    'null',
    '[]',
    '0',
    '"ok"',
    'x'.repeat(17000),
  ])('fails closed for an invalid response body', async (body) => {
    replies(body);
    await expect(new NotificationGateway(config, db).send(input)).resolves.toMatchObject({
      kind: 'UNKNOWN',
    });
  });
  it('does not accept errcode=0 on a failing HTTP response', async () => {
    replies('{"errcode":0}', 503);
    await expect(new NotificationGateway(config, db).sendProbe(input)).resolves.toEqual({
      kind: 'UNKNOWN',
      code: 'GATEWAY_EXCEPTION',
    });
  });
  it.each([40001, 42001])(
    'refreshes an invalid access token once, without treating the next malformed result as success (%i)',
    async (errcode) => {
      let tokenCalls = 0;
      let sends = 0;
      global.fetch = jest.fn((url: string | URL | Request) => {
        if (
          (typeof url === 'string' ? url : url instanceof URL ? url.toString() : url.url).includes(
            '/cgi-bin/token',
          )
        ) {
          tokenCalls++;
          return Promise.resolve(
            new Response(
              JSON.stringify({ access_token: `test-token-${tokenCalls}`, expires_in: 7200 }),
            ),
          );
        }
        sends++;
        return Promise.resolve(new Response(JSON.stringify(sends === 1 ? { errcode } : {})));
      }) as typeof fetch;
      await expect(new NotificationGateway(config, db).send(input)).resolves.toEqual({
        kind: 'UNKNOWN',
        code: 'WECHAT_RESPONSE_INVALID',
      });
      expect(tokenCalls).toBe(2);
      expect(sends).toBe(2);
    },
  );
  it('does not log fetch exception messages containing tokens or response text', async () => {
    global.fetch = jest
      .fn()
      .mockRejectedValue(
        new Error('private-response access_token=test-sensitive-token'),
      ) as typeof fetch;
    await expect(new NotificationGateway(config, db).sendProbe(input)).resolves.toMatchObject({
      kind: 'UNKNOWN',
    });
    expect(JSON.stringify(warn.mock.calls)).not.toContain('test-sensitive-token');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('private-response');
  });
});
