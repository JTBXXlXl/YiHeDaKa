import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import type { NextFunction, Response } from 'express';
import { ApiExceptionFilter } from '../src/common/http/api-exception.filter';
import { ApiResponseInterceptor } from '../src/common/http/api-response.interceptor';
import { API_GLOBAL_PREFIX } from '../src/common/http/api-paths';
import { RequestIdMiddleware, type RequestWithId } from '../src/common/http/request-id.middleware';
import { createValidationPipe } from '../src/common/http/validation.pipe';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { AccessGuard } from '../src/modules/auth/access.guard';
import { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';
import { GroupService } from '../src/modules/group/group.service';
import { GroupActivityAccessService } from '../src/modules/group/group-activity-access.service';
import { ActivityRulePolicy } from '../src/modules/activity/activity-rule.policy';
import { ActivityService } from '../src/modules/activity/activity.service';
import { InviteController } from '../src/modules/invite/invite.controller';
import { InviteService } from '../src/modules/invite/invite.service';
import { InviteCarrierController } from '../src/modules/invite/invite-carrier.controller';
import { InviteCarrierService } from '../src/modules/invite/invite-carrier.service';
import { InviteAnalyticsController } from '../src/modules/invite/invite-analytics.controller';
import { InviteAnalyticsService } from '../src/modules/invite/invite-analytics.service';
import { INVITE_CARRIER_STORE } from '../src/modules/invite/invite-carrier.store';
import { WECHAT_SHARE_GATEWAY } from '../src/modules/invite/wechat-share.gateway';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { allowContentSafety } from './content-safety.stub';

const db = new PrismaClient();
const testPng = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(32)]);
const assets = new Map<string, { ownerId: string; inviteId: string; image: Buffer }>();
const links = new Map<string, string>();
@Module({
  controllers: [InviteController, InviteCarrierController, InviteAnalyticsController],
  providers: [
    { provide: ContentSafetyService, useValue: allowContentSafety },
    InviteService,
    InviteCarrierService,
    InviteAnalyticsService,
    GroupService,
    GroupActivityAccessService,
    ActivityRulePolicy,
    ActivityService,
    AuditService,
    OutboxService,
    {
      provide: AvatarUrlPresenter,
      useValue: {
        present: (v: string | null | undefined) => Promise.resolve(v ?? null),
        presentMany: (values: Array<string | null>) => Promise.resolve(values),
      },
    },
    { provide: PrismaService, useValue: db },
    {
      provide: ConfigService,
      useValue: {
        get: (key: string) => (key === 'INVITE_PAGE_PATH' ? 'pages/invite/index' : undefined),
      },
    },
    {
      provide: WECHAT_SHARE_GATEWAY,
      useValue: {
        generateUrlLink: () => Promise.resolve('https://wxaurl.cn/e2e'),
        generateMiniCode: () => Promise.resolve(testPng),
      },
    },
    {
      provide: INVITE_CARRIER_STORE,
      useValue: {
        getLink: (id: string) => Promise.resolve(links.get(id) ?? null),
        setLink: (id: string, link: string) => {
          links.set(id, link);
          return Promise.resolve();
        },
        putImage: (id: string, ownerId: string, inviteId: string, image: Buffer) => {
          assets.set(id, { ownerId, inviteId, image });
          return Promise.resolve();
        },
        getImage: (id: string) => Promise.resolve(assets.get(id) ?? null),
      },
    },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: ApiResponseInterceptor },
  ],
})
class InviteApiTestModule {}

describe('M2-BE-04 invite API', () => {
  const users: string[] = [];
  const groups: string[] = [];
  const invites: string[] = [];
  let baseUrl = '';
  let close: (() => Promise<void>) | undefined;

  beforeAll(async () => {
    await db.$connect();
    const module = await Test.createTestingModule({ imports: [InviteApiTestModule] })
      .overrideGuard(AccessGuard)
      .useValue({
        canActivate: (context: { switchToHttp: () => { getRequest: () => RequestWithId } }) => {
          const request = context.switchToHttp().getRequest();
          const id = request.header('x-test-user');
          if (!id) return false;
          request.authUser = { id, status: 'ACTIVE' };
          return true;
        },
      })
      .compile();
    const app = module.createNestApplication();
    const middleware = new RequestIdMiddleware();
    app.use((request: RequestWithId, response: Response, next: NextFunction) =>
      middleware.use(request, response, next),
    );
    app.useGlobalPipes(createValidationPipe());
    app.setGlobalPrefix(API_GLOBAL_PREFIX);
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
    close = () => app.close();
  });

  afterAll(async () => {
    const ids = [...groups, ...invites];
    const eventIds = (
      await db.outboxEvent.findMany({ where: { aggregateId: { in: ids } }, select: { id: true } })
    ).map((event) => event.id);
    await db.processedEvent.deleteMany({ where: { eventId: { in: eventIds } } });
    await db.outboxEvent.deleteMany({ where: { aggregateId: { in: ids } } });
    await db.auditLog.deleteMany({ where: { actorId: { in: users } } });
    await db.inviteClaim.deleteMany({ where: { inviteId: { in: invites } } });
    await db.inviteEvent.deleteMany({ where: { inviteId: { in: invites } } });
    await db.inviteChannel.deleteMany({ where: { inviteId: { in: invites } } });
    await db.invite.deleteMany({ where: { id: { in: invites } } });
    await db.groupApplication.deleteMany({ where: { groupId: { in: groups } } });
    await db.groupMember.deleteMany({ where: { groupId: { in: groups } } });
    await db.group.deleteMany({ where: { id: { in: groups } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await close?.();
    await db.$disconnect();
  });

  it('validates DTOs, requires authentication, joins and revokes', async () => {
    const owner = randomUUID();
    const member = randomUUID();
    users.push(owner, member);
    await db.user.createMany({
      data: [
        { id: owner, openid: `invite-api-${owner}` },
        { id: member, openid: `invite-api-${member}` },
      ],
    });
    const group = await db.group.create({
      data: {
        ownerId: owner,
        name: '接口邀请群',
        visibility: 'PRIVATE',
        joinPolicy: 'DIRECT',
        members: { create: { userId: owner, role: 'OWNER' } },
      },
    });
    groups.push(group.id);
    const url = `${baseUrl}/api/v1/invites`;
    const headers = { 'x-test-user': owner, 'content-type': 'application/json' };
    expect(
      (
        await fetch(`${url}/resolve`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ code: 'x' }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify({ targetType: 'GROUP', targetId: 'bad' }),
        })
      ).status,
    ).toBe(400);
    const created = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ targetType: 'GROUP', targetId: group.id }),
    });
    expect(created.status).toBe(201);
    const invite = ((await created.json()) as { data: { id: string; code: string } }).data;
    invites.push(invite.id);
    const card = await fetch(`${url}/${invite.id}/carriers/card`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ code: invite.code }),
    });
    expect(card.status).toBe(200);
    const cardData = ((await card.json()) as { data: { path: string; channelId: string } }).data;
    expect(cardData.path).toContain(invite.code);
    expect(cardData.path).toContain(cardData.channelId);
    const openHeaders = {
      'content-type': 'application/json',
      'idempotency-key': `open_${randomUUID().replace(/-/g, '')}`,
    };
    const openBody = JSON.stringify({ code: invite.code, channelId: cardData.channelId });
    const opened = await fetch(`${url}/${invite.id}/events/open`, {
      method: 'POST',
      headers: openHeaders,
      body: openBody,
    });
    expect(opened.status).toBe(200);
    expect(
      (
        await fetch(`${url}/${invite.id}/events/open`, {
          method: 'POST',
          headers: openHeaders,
          body: openBody,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await fetch(`${url}/${invite.id}/events/open`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: openBody,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(`${url}/${invite.id}/events/login`, {
          method: 'POST',
          headers: openHeaders,
          body: openBody,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(`${url}/${invite.id}/events/login`, {
          method: 'POST',
          headers: {
            ...openHeaders,
            'x-test-user': member,
            'idempotency-key': `login_${randomUUID().replace(/-/g, '')}`,
          },
          body: openBody,
        })
      ).status,
    ).toBe(200);
    const secondCard = await fetch(`${url}/${invite.id}/carriers/card`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ code: invite.code, channelCode: 'second' }),
    });
    const secondChannel = ((await secondCard.json()) as { data: { channelId: string } }).data
      .channelId;
    expect(secondChannel).not.toBe(cardData.channelId);
    expect(
      (
        await fetch(`${url}/${invite.id}/events/open`, {
          method: 'POST',
          headers: openHeaders,
          body: JSON.stringify({ code: invite.code, channelId: secondChannel }),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await fetch(`${url}/${invite.id}/events/open`, {
          method: 'POST',
          headers: openHeaders,
          body: JSON.stringify({ code: invite.code, channelId: randomUUID() }),
        })
      ).status,
    ).toBe(404);
    const link = await fetch(`${url}/${invite.id}/carriers/url-link`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ code: invite.code }),
    });
    expect(link.status).toBe(200);
    const mini = await fetch(`${url}/${invite.id}/carriers/mini-code`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ code: invite.code }),
    });
    expect(mini.status).toBe(200);
    const assetPath = ((await mini.json()) as { data: { assetPath: string } }).data.assetPath;
    expect(
      (await fetch(`${baseUrl}${assetPath}`, { headers: { 'x-test-user': member } })).status,
    ).toBe(404);
    const asset = await fetch(`${baseUrl}${assetPath}`, { headers: { 'x-test-user': owner } });
    expect(asset.status).toBe(200);
    expect(asset.headers.get('cache-control')).toContain('no-store');
    expect(
      (
        await fetch(`${url}/${invite.id}/carriers/poster`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ code: invite.code }),
        })
      ).status,
    ).toBe(200);
    const memberHeaders = { 'x-test-user': member, 'content-type': 'application/json' };
    const resolved = await fetch(`${url}/resolve`, {
      method: 'POST',
      headers: memberHeaders,
      body: JSON.stringify({ code: invite.code }),
    });
    expect(((await resolved.json()) as { data: { status: string } }).data.status).toBe('ACTIVE');
    const joined = await fetch(`${url}/join`, {
      method: 'POST',
      headers: memberHeaders,
      body: JSON.stringify({ code: invite.code, channelId: cardData.channelId }),
    });
    expect(((await joined.json()) as { data: { status: string } }).data.status).toBe('ACTIVE');
    const stats = await fetch(`${url}/${invite.id}/statistics`, { headers });
    expect(stats.status).toBe(200);
    const statsData = (
      (await stats.json()) as {
        data: { channels: { id: string; opens: number; logins: number; joins: number }[] };
      }
    ).data;
    expect(statsData.channels.find((c) => c.id === cardData.channelId)).toMatchObject({
      opens: 1,
      logins: 1,
      joins: 1,
    });
    expect(statsData.channels.find((c) => c.id === secondChannel)?.opens).toBe(1);
    expect((await fetch(`${url}/${invite.id}/statistics`, { headers: memberHeaders })).status).toBe(
      404,
    );
    expect(
      (await db.inviteEvent.findFirst({ where: { inviteId: invite.id, eventType: 'OPEN' } }))
        ?.visitorUserId,
    ).toBeNull();
    expect(
      (await fetch(`${url}/${invite.id}/revoke`, { method: 'POST', headers: memberHeaders }))
        .status,
    ).toBe(404);
    expect((await fetch(`${url}/${invite.id}/revoke`, { method: 'POST', headers })).status).toBe(
      200,
    );
  });
});
