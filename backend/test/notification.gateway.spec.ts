import type { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../src/config/environment';
import type { PrismaService } from '../src/database/prisma.service';
import {
  NotificationGateway,
  REMINDER_TEMPLATE_FIELDS,
} from '../src/modules/notification/notification.gateway';

describe('NotificationGateway live subscribeMessage', () => {
  const originalFetch = global.fetch;
  const originalMode = process.env.WECHAT_NOTIFICATION_MODE;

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

  const db = {
    user: {
      findUnique: jest.fn(),
    },
    activity: {
      findUnique: jest.fn(),
    },
  } as unknown as PrismaService;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.resetAllMocks();
    if (originalMode === undefined) delete process.env.WECHAT_NOTIFICATION_MODE;
    else process.env.WECHAT_NOTIFICATION_MODE = originalMode;
  });

  it('maps 一次性订阅「签到提醒」fields and sends subscribe message in live mode', async () => {
    process.env.WECHAT_NOTIFICATION_MODE = 'live';
    (db.user.findUnique as jest.Mock).mockResolvedValue({ openid: 'oREAL_OPENID' });
    (db.activity.findUnique as jest.Mock).mockResolvedValue({
      title: '晨读打卡活动名称超长会被截断到二十字以外的部分',
      timezone: 'Asia/Shanghai',
      rule: { dailyEndTime: '20:00' },
      owner: { nickname: '创建人昵称也需要截断到二十个汉字以外的尾巴' },
    });

    const bodies: Array<Record<string, unknown>> = [];
    global.fetch = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/cgi-bin/token')) {
        return Promise.resolve(
          new Response(JSON.stringify({ access_token: 'access_token_123', expires_in: 7200 }), {
            headers: { 'content-type': 'application/json' },
          }),
        );
      }
      bodies.push(typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {});
      return Promise.resolve(
        new Response(JSON.stringify({ errcode: 0, errmsg: 'ok' }), {
          headers: { 'content-type': 'application/json' },
        }),
      );
    }) as typeof fetch;

    const gateway = new NotificationGateway(config, db);
    const activityId = '11111111-1111-1111-1111-111111111111';
    const templateId = '6Ab91SL96FSvMNWSKuQhuUCxhrelaIfE8rfrvDHbC78';
    await expect(
      gateway.send({
        userId: '22222222-2222-2222-2222-222222222222',
        activityId,
        businessDate: '2026-11-20',
        templateId,
        purpose: 'INCOMPLETE_REMINDER',
      }),
    ).resolves.toEqual({ kind: 'SENT' });

    expect(bodies).toHaveLength(1);
    const body = bodies[0];
    expect(body.template_id).toBe(templateId);
    expect(body.touser).toBe('oREAL_OPENID');
    expect(body.page).toBe(`pages/activity-detail/index?id=${encodeURIComponent(activityId)}`);
    expect(body.miniprogram_state).toBe('formal');
    const data = body.data as Record<string, { value: string }>;
    expect(data[REMINDER_TEMPLATE_FIELDS.activityName].value).toHaveLength(20);
    expect(data[REMINDER_TEMPLATE_FIELDS.deadline].value).toBe('2026年11月20日 20:00');
    expect(data[REMINDER_TEMPLATE_FIELDS.creator].value).toHaveLength(20);
  });

  it('fails closed for local openid without calling WeChat send', async () => {
    process.env.WECHAT_NOTIFICATION_MODE = 'live';
    (db.user.findUnique as jest.Mock).mockResolvedValue({ openid: 'local_dev_user' });
    const fetchMock = jest.fn();
    global.fetch = fetchMock as typeof fetch;

    const gateway = new NotificationGateway(config, db);
    await expect(
      gateway.send({
        userId: 'u',
        activityId: 'a',
        businessDate: '2026-11-20',
        templateId: 'tmpl',
      }),
    ).resolves.toEqual({ kind: 'FAILED', code: 'OPENID_UNAVAILABLE' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('maps user-refuse errcode to FAILED', async () => {
    process.env.WECHAT_NOTIFICATION_MODE = 'live';
    (db.user.findUnique as jest.Mock).mockResolvedValue({ openid: 'oREAL' });
    (db.activity.findUnique as jest.Mock).mockResolvedValue({
      title: '任务',
      timezone: 'Asia/Shanghai',
      rule: null,
      owner: { nickname: '张三' },
    });
    global.fetch = jest.fn((input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/cgi-bin/token')) {
        return Promise.resolve(
          new Response(JSON.stringify({ access_token: 'access_token_123', expires_in: 7200 }), {
            headers: { 'content-type': 'application/json' },
          }),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ errcode: 43101, errmsg: 'user refuse' }), {
          headers: { 'content-type': 'application/json' },
        }),
      );
    }) as typeof fetch;

    const gateway = new NotificationGateway(config, db);
    await expect(
      gateway.send({
        userId: 'u',
        activityId: 'a',
        businessDate: '2026-11-20',
        templateId: 'tmpl',
      }),
    ).resolves.toEqual({ kind: 'FAILED', code: 'WECHAT_43101' });
  });
});
