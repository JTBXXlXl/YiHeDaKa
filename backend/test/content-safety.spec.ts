import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../src/database/prisma.service';
import type { EnvironmentVariables } from '../src/config/environment';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';
import { validateEnvironment } from '../src/config/environment';

const userId = '11111111-1111-4111-8111-111111111111';

function setup(mode: 'off' | 'sandbox' | 'live' = 'live', nodeEnv = 'test') {
  const config = {
    get: (key: string) =>
      ({
        WECHAT_CONTENT_SAFETY_MODE: mode,
        NODE_ENV: nodeEnv,
        WECHAT_APP_ID: 'test-appid',
        WECHAT_APP_SECRET: 'test-secret',
      })[key],
  } as ConfigService<EnvironmentVariables, true>;
  const db = {
    user: { findUnique: jest.fn().mockResolvedValue({ openid: 'valid_openid' }) },
  } as unknown as PrismaService;
  const drafts = { saveFailure: jest.fn() } as unknown as ContentSafetyDraftService;
  return { service: new ContentSafetyService(config, db, drafts), db };
}

describe('WeChat text content safety', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('requests media review with the server-owned openid and keeps acceptance separate from pass', async () => {
    let calls = 0;
    let requestBody = '';
    global.fetch = jest.fn((_url: string | URL, init?: RequestInit) => {
      void _url;
      calls += 1;
      if (calls === 2 && typeof init?.body === 'string') requestBody = init.body;
      return Promise.resolve(
        new Response(
          JSON.stringify(
            calls === 1
              ? { access_token: 'token', expires_in: 7200 }
              : { errcode: 0, trace_id: 'trace-id' },
          ),
          { status: 200 },
        ),
      );
    }) as typeof fetch;
    const { service } = setup();
    await expect(
      service.requestMediaReview(userId, 2, 'https://example.com/image.png'),
    ).resolves.toBe('trace-id');
    const body: unknown = JSON.parse(requestBody);
    expect(body).toMatchObject({ version: 2, openid: 'valid_openid', media_type: 2 });
  });

  it.each(['pass', 'risky', 'review'])(
    'handles %s without publishing unsafe text',
    async (suggest) => {
      const calls: Array<{ url: string; body?: string }> = [];
      global.fetch = jest.fn((url: string | URL, init?: RequestInit) => {
        calls.push({ url: String(url), body: init?.body as string | undefined });
        return Promise.resolve(
          new Response(
            JSON.stringify(
              calls.length === 1
                ? { access_token: 'valid-token', expires_in: 7200 }
                : { errcode: 0, result: { suggest } },
            ),
            { status: 200 },
          ),
        );
      }) as typeof fetch;
      const { service } = setup();
      const action = service.assertTextAllowed(userId, 2, '测试内容');
      if (suggest === 'pass') await expect(action).resolves.toBeUndefined();
      else if (suggest === 'review')
        await expect(action).rejects.toMatchObject({
          status: 409,
          response: { message: '内容暂不能发布，请修改后重试' },
        });
      else await expect(action).rejects.toMatchObject({ status: 400 });
      expect(calls[1].url).toContain('/wxa/msg_sec_check');
      expect(JSON.parse(calls[1].body!)).toMatchObject({
        version: 2,
        scene: 2,
        openid: 'valid_openid',
        content: '测试内容',
      });
    },
  );

  it('fails closed on a WeChat error', async () => {
    global.fetch = jest.fn(() =>
      Promise.resolve(new Response(JSON.stringify({ errcode: 45009 }), { status: 200 })),
    ) as typeof fetch;
    await expect(setup().service.assertTextAllowed(userId, 1, '昵称')).rejects.toMatchObject({
      status: 503,
    });
  });

  it('returns a private draft reference when a profile edit is rejected', async () => {
    let calls = 0;
    global.fetch = jest.fn(() =>
      Promise.resolve(
        new Response(
          JSON.stringify(
            ++calls === 1
              ? { access_token: 'token', expires_in: 7200 }
              : { errcode: 0, result: { suggest: 'risky' } },
          ),
        ),
      ),
    ) as typeof fetch;
    const { db } = setup();
    const drafts = { saveFailure: jest.fn().mockResolvedValue('draft-id') };
    const service = new ContentSafetyService(
      {
        get: (key: string) =>
          ({
            WECHAT_CONTENT_SAFETY_MODE: 'live',
            NODE_ENV: 'test',
            WECHAT_APP_ID: 'a',
            WECHAT_APP_SECRET: 'b',
          })[key],
      } as ConfigService<EnvironmentVariables, true>,
      db,
      drafts as unknown as ContentSafetyDraftService,
    );
    await expect(
      service.assertTextAllowed(userId, 1, '不合规内容', {
        kind: 'PROFILE_EDIT',
        targetId: userId,
        snapshot: { nickname: '不合规内容' },
      }),
    ).rejects.toMatchObject({
      status: 400,
      response: { details: { draftId: 'draft-id', draftSaved: true } },
    });
    expect(drafts.saveFailure).toHaveBeenCalledWith(
      expect.objectContaining({
        userId,
        kind: 'PROFILE_EDIT',
        noticeKind: 'CONTENT_EDIT_NEEDS_EDIT',
      }),
    );
  });

  it('keeps a profile edit rejected when saving the private draft fails', async () => {
    let calls = 0;
    global.fetch = jest.fn(() =>
      Promise.resolve(
        new Response(
          JSON.stringify(
            ++calls === 1
              ? { access_token: 'token', expires_in: 7200 }
              : { errcode: 0, result: { suggest: 'review' } },
          ),
        ),
      ),
    ) as typeof fetch;
    const { db } = setup();
    const drafts = { saveFailure: jest.fn().mockRejectedValue(new Error('database unavailable')) };
    const service = new ContentSafetyService(
      {
        get: (key: string) =>
          ({
            WECHAT_CONTENT_SAFETY_MODE: 'live',
            NODE_ENV: 'test',
            WECHAT_APP_ID: 'a',
            WECHAT_APP_SECRET: 'b',
          })[key],
      } as ConfigService<EnvironmentVariables, true>,
      db,
      drafts as unknown as ContentSafetyDraftService,
    );
    await expect(
      service.assertTextAllowed(userId, 1, '待修改内容', {
        kind: 'PROFILE_EDIT',
        targetId: userId,
        snapshot: { nickname: '待修改内容' },
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: { details: { draftId: null, draftSaved: false } },
    });
  });

  it('saves a rejected group creation as a private draft with a fixed notice kind', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: 'token', expires_in: 7200 })),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ errcode: 0, result: { suggest: 'risky' } })),
      );
    const config = {
      get: (key: string) =>
        ({
          WECHAT_CONTENT_SAFETY_MODE: 'live',
          NODE_ENV: 'test',
          WECHAT_APP_ID: 'a',
          WECHAT_APP_SECRET: 'b',
        })[key],
    } as ConfigService<EnvironmentVariables, true>;
    const db = {
      user: { findUnique: jest.fn().mockResolvedValue({ openid: 'valid_openid' }) },
    } as unknown as PrismaService;
    const drafts = { saveFailure: jest.fn().mockResolvedValue('group-draft-id') };
    const service = new ContentSafetyService(
      config,
      db,
      drafts as unknown as ContentSafetyDraftService,
    );
    await expect(
      service.assertTextAllowed(userId, 3, '违规圈名', {
        kind: 'GROUP_EDIT',
        requestKey: 'stable-key',
        snapshot: { name: '违规圈名' },
      }),
    ).rejects.toMatchObject({
      response: { details: { draftId: 'group-draft-id', draftSaved: true } },
    });
    expect(drafts.saveFailure).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'GROUP_EDIT',
        requestKey: 'stable-key',
        noticeKind: 'CONTENT_DRAFT_NEEDS_EDIT',
      }),
    );
  });

  it('uses the draft notice kind for a rejected plan creation', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: 'token', expires_in: 7200 })),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ errcode: 0, result: { suggest: 'risky' } })),
      );
    const config = {
      get: (key: string) =>
        ({
          WECHAT_CONTENT_SAFETY_MODE: 'live',
          NODE_ENV: 'test',
          WECHAT_APP_ID: 'a',
          WECHAT_APP_SECRET: 'b',
        })[key],
    } as ConfigService<EnvironmentVariables, true>;
    const db = {
      user: { findUnique: jest.fn().mockResolvedValue({ openid: 'valid_openid' }) },
    } as unknown as PrismaService;
    const drafts = { saveFailure: jest.fn().mockResolvedValue('plan-draft-id') };
    const service = new ContentSafetyService(
      config,
      db,
      drafts as unknown as ContentSafetyDraftService,
    );
    await expect(
      service.assertTextAllowed(userId, 3, '违规计划', {
        kind: 'PLAN_EDIT',
        requestKey: 'stable-plan-key',
        snapshot: { name: '违规计划' },
      }),
    ).rejects.toMatchObject({
      response: { details: { draftId: 'plan-draft-id', draftSaved: true } },
    });
    expect(drafts.saveFailure).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'PLAN_EDIT',
        requestKey: 'stable-plan-key',
        noticeKind: 'CONTENT_DRAFT_NEEDS_EDIT',
      }),
    );
  });

  it('uses the draft notice kind for a rejected template creation', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: 'token', expires_in: 7200 })),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ errcode: 0, result: { suggest: 'risky' } })),
      );
    const config = {
      get: (key: string) =>
        ({
          WECHAT_CONTENT_SAFETY_MODE: 'live',
          NODE_ENV: 'test',
          WECHAT_APP_ID: 'a',
          WECHAT_APP_SECRET: 'b',
        })[key],
    } as ConfigService<EnvironmentVariables, true>;
    const db = {
      user: { findUnique: jest.fn().mockResolvedValue({ openid: 'valid_openid' }) },
    } as unknown as PrismaService;
    const drafts = { saveFailure: jest.fn().mockResolvedValue('template-draft-id') };
    const service = new ContentSafetyService(
      config,
      db,
      drafts as unknown as ContentSafetyDraftService,
    );
    await expect(
      service.assertTextAllowed(userId, 3, '违规模板', {
        kind: 'TEMPLATE_EDIT',
        requestKey: 'stable-template-key',
        snapshot: { name: '违规模板' },
      }),
    ).rejects.toMatchObject({
      response: { details: { draftId: 'template-draft-id', draftSaved: true } },
    });
    expect(drafts.saveFailure).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'TEMPLATE_EDIT',
        requestKey: 'stable-template-key',
        noticeKind: 'CONTENT_DRAFT_NEEDS_EDIT',
      }),
    );
  });

  it('stores a rejected upload filename as a private upload intent notice', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: 'token', expires_in: 7200 })),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ errcode: 0, result: { suggest: 'risky' } })),
      );
    const config = {
      get: (key: string) =>
        ({
          WECHAT_CONTENT_SAFETY_MODE: 'live',
          NODE_ENV: 'test',
          WECHAT_APP_ID: 'a',
          WECHAT_APP_SECRET: 'b',
        })[key],
    } as ConfigService<EnvironmentVariables, true>;
    const db = {
      user: { findUnique: jest.fn().mockResolvedValue({ openid: 'valid_openid' }) },
    } as unknown as PrismaService;
    const drafts = { saveFailure: jest.fn().mockResolvedValue('upload-draft-id') };
    const service = new ContentSafetyService(
      config,
      db,
      drafts as unknown as ContentSafetyDraftService,
    );
    await expect(
      service.assertTextAllowed(userId, 3, '违规文件名.png', {
        kind: 'UPLOAD_INTENT',
        requestKey: 'stable-upload-key',
        snapshot: { originalName: '违规文件名.png' },
      }),
    ).rejects.toMatchObject({
      response: { details: { draftId: 'upload-draft-id', draftSaved: true } },
    });
    expect(drafts.saveFailure).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'UPLOAD_INTENT',
        requestKey: 'stable-upload-key',
        noticeKind: 'CONTENT_UPLOAD_NEEDS_EDIT',
      }),
    );
  });

  it('refreshes a short-lived token before the next content check', async () => {
    let tokenRequests = 0;
    global.fetch = jest.fn((url: string | URL) => {
      if (String(url).includes('/cgi-bin/token')) {
        tokenRequests += 1;
        return Promise.resolve(
          new Response(JSON.stringify({ access_token: `token-${tokenRequests}`, expires_in: 30 })),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ errcode: 0, result: { suggest: 'pass' } })),
      );
    }) as typeof fetch;
    const { service } = setup();
    await service.assertTextAllowed(userId, 1, '昵称一');
    await service.assertTextAllowed(userId, 1, '昵称二');
    expect(tokenRequests).toBe(2);
  });

  it('fails closed when WeChat returns an invalid token lifetime', async () => {
    global.fetch = jest.fn(() =>
      Promise.resolve(new Response(JSON.stringify({ access_token: 'token', expires_in: 0 }))),
    ) as typeof fetch;
    await expect(setup().service.assertTextAllowed(userId, 1, '昵称')).rejects.toMatchObject({
      status: 503,
    });
  });

  it('does not call WeChat for blank text or explicit sandbox mode', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as typeof fetch;
    await setup().service.assertTextAllowed(userId, 1, '   ');
    await setup('sandbox').service.assertTextAllowed(userId, 1, '测试');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['off', 'sandbox'])('rejects %s in production before reading user data', async (mode) => {
    const { service } = setup(mode as 'off' | 'sandbox', 'production');
    await expect(service.assertTextAllowed(userId, 1, '昵称')).rejects.toMatchObject({
      status: 503,
    });
  });

  it.each(['off', 'sandbox'])('rejects production config with %s safety mode', (mode) => {
    expect(() =>
      validateEnvironment({
        NODE_ENV: 'production',
        WECHAT_CONTENT_SAFETY_MODE: mode,
        DATABASE_URL: 'postgresql://localhost:5432/test',
        REDIS_HOST: 'localhost',
      }),
    ).toThrow('生产环境必须启用微信内容安全 live 模式');
  });
});
