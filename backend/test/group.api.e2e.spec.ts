import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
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
import { AccessGuard, OptionalAccessGuard } from '../src/modules/auth/access.guard';
import { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';
import { GroupController } from '../src/modules/group/group.controller';
import { GroupDiscoverController } from '../src/modules/group/group-discover.controller';
import { GroupService } from '../src/modules/group/group.service';
import { GroupLeaderboardService } from '../src/modules/group/group-leaderboard.service';
import { CompletionLeaderboardController } from '../src/modules/group/completion-leaderboard.controller';
import { CompletionLeaderboardService } from '../src/modules/group/completion-leaderboard.service';
import { CheckinFeedService } from '../src/modules/checkin/checkin-feed.service';
import { GroupCompletionStatisticsController } from '../src/modules/statistics/group-completion-statistics.controller';
import { GroupCompletionStatisticsService } from '../src/modules/statistics/group-completion-statistics.service';
import { GroupManagementController } from '../src/modules/group/group-management.controller';
import { GroupManagementService } from '../src/modules/group/group-management.service';
import { ActivityGroupLifecycleService } from '../src/modules/activity/activity-group-lifecycle.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';

const db = new PrismaClient();
@Module({
  controllers: [
    GroupDiscoverController,
    GroupController,
    GroupManagementController,
    CompletionLeaderboardController,
    GroupCompletionStatisticsController,
  ],
  providers: [
    { provide: ContentSafetyDraftService, useValue: {} },
    { provide: ConfigService, useValue: { get: () => 'off' } },
    GroupService,
    GroupLeaderboardService,
    CompletionLeaderboardService,
    CheckinFeedService,
    GroupCompletionStatisticsService,
    GroupManagementService,
    {
      provide: ContentSafetyService,
      useValue: { assertTextAllowed: jest.fn().mockResolvedValue(undefined) },
    },
    ActivityGroupLifecycleService,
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
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: ApiResponseInterceptor },
  ],
})
class GroupApiTestModule {}

describe('M2-BE-01 group API', () => {
  const users: string[] = [];
  const groups: string[] = [];
  let baseUrl = '';
  let close: (() => Promise<void>) | undefined;

  beforeAll(async () => {
    await db.$connect();
    const module = await Test.createTestingModule({ imports: [GroupApiTestModule] })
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
      .overrideGuard(OptionalAccessGuard)
      .useValue({
        canActivate: (context: { switchToHttp: () => { getRequest: () => RequestWithId } }) => {
          const request = context.switchToHttp().getRequest();
          const id = request.header('x-test-user');
          if (id) request.authUser = { id, status: 'ACTIVE' };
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
    const eventIds = (
      await db.outboxEvent.findMany({
        where: { aggregateId: { in: groups } },
        select: { id: true },
      })
    ).map((x) => x.id);
    await db.processedEvent.deleteMany({ where: { eventId: { in: eventIds } } });
    await db.outboxEvent.deleteMany({ where: { aggregateId: { in: groups } } });
    await db.auditLog.deleteMany({ where: { actorId: { in: users } } });
    await db.auditLog.deleteMany({ where: { targetType: 'Group', targetId: { in: groups } } });
    await db.groupManagementLog.deleteMany({ where: { groupId: { in: groups } } });
    await db.groupApplication.deleteMany({ where: { groupId: { in: groups } } });
    await db.groupMember.deleteMany({ where: { groupId: { in: groups } } });
    await db.group.deleteMany({ where: { id: { in: groups } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await close?.();
    await db.$disconnect();
  });

  it('validates, creates, hides and rejects unauthorized changes', async () => {
    const owner = randomUUID();
    const outsider = randomUUID();
    users.push(owner, outsider);
    await db.user.createMany({
      data: [
        { id: owner, openid: `api-${owner}` },
        { id: outsider, openid: `api-${outsider}` },
      ],
    });
    const bad = await fetch(`${baseUrl}/api/v1/groups`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-test-user': owner,
        'idempotency-key': 'group-api-test',
      },
      body: JSON.stringify({ name: '' }),
    });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { code: string }).code).toBe('VALIDATION_FAILED');
    const created = await fetch(`${baseUrl}/api/v1/groups`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-test-user': owner,
        'idempotency-key': 'group-api-test',
      },
      body: JSON.stringify({ name: '协议群' }),
    });
    expect(created.status).toBe(201);
    const body = (await created.json()) as { requestId: string; data: { id: string } };
    expect(body.requestId).toMatch(/^req_/);
    groups.push(body.data.id);
    const period = new Date().toISOString().slice(0, 10);
    const leaderboard = await fetch(
      `${baseUrl}/api/v1/groups/${body.data.id}/completion-leaderboard?scopeType=GROUP&metric=VALID_SUBMISSION_COUNT&periodType=DAY&period=${period}`,
      {
        headers: { 'x-test-user': owner },
      },
    );
    expect(leaderboard.status).toBe(200);
    expect(
      (
        (await leaderboard.json()) as {
          data: { metricVersion: number; items: Array<{ value: number }> };
        }
      ).data,
    ).toMatchObject({ metricVersion: 2, items: [{ value: 0 }] });
    const hiddenLeaderboard = await fetch(
      `${baseUrl}/api/v1/groups/${body.data.id}/completion-leaderboard?scopeType=GROUP&metric=VALID_SUBMISSION_COUNT&periodType=DAY&period=${period}`,
      {
        headers: { 'x-test-user': outsider },
      },
    );
    expect(hiddenLeaderboard.status).toBe(404);
    const statistics = await fetch(
      `${baseUrl}/api/v1/groups/${body.data.id}/completion-statistics?scopeType=GROUP&periodType=DAY&from=${period}&to=${period}`,
      {
        headers: { 'x-test-user': owner },
      },
    );
    expect(statistics.status).toBe(200);
    expect(
      (
        (await statistics.json()) as {
          data: { totals: { validSubmissionCount: number; requiredMemberDays: number | null } };
        }
      ).data.totals,
    ).toMatchObject({ validSubmissionCount: 0, requiredMemberDays: null });
    const hidden = await fetch(`${baseUrl}/api/v1/groups/${body.data.id}`, {
      headers: { 'x-test-user': outsider },
    });
    expect(hidden.status).toBe(403);
    expect(((await hidden.json()) as { code: string }).code).toBe('GROUP_INVITE_REQUIRED');
    const denied = await fetch(`${baseUrl}/api/v1/groups/${body.data.id}`, {
      method: 'PATCH',
      headers: { 'x-test-user': outsider, 'content-type': 'application/json' },
      body: JSON.stringify({ name: '越权' }),
    });
    expect(denied.status).toBe(404);
  });

  it('lets guests search discoverable groups without exposing private groups', async () => {
    const owner = randomUUID();
    users.push(owner);
    await db.user.create({ data: { id: owner, openid: `api-${owner}` } });
    const visible = await db.group.create({
      data: {
        ownerId: owner,
        name: `公开圈-${owner}`,
        visibility: 'DISCOVERABLE',
        status: 'ACTIVE',
      },
    });
    const privateGroup = await db.group.create({
      data: { ownerId: owner, name: `私有圈-${owner}`, visibility: 'PRIVATE', status: 'ACTIVE' },
    });
    groups.push(visible.id, privateGroup.id);
    const response = await fetch(`${baseUrl}/api/v1/groups/search?q=${owner}`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: { items: Array<Record<string, unknown>> } };
    expect(body.data.items.map((item) => item.id)).toEqual([visible.id]);
    expect(body.data.items[0]).toMatchObject({ myRole: null, applicationStatus: null });
    const boardQuery = 'scopeType=GROUP&metric=VALID_SUBMISSION_COUNT&periodType=ALL';
    const publicBoard = await fetch(
      `${baseUrl}/api/v1/groups/discover/${visible.id}/completion-leaderboard?${boardQuery}`,
    );
    expect(publicBoard.status).toBe(200);
    const publicBoardBody = (await publicBoard.json()) as {
      data: { items: Array<Record<string, unknown>> };
    };
    expect(publicBoardBody.data.items).toEqual([]);
    const privateBoard = await fetch(
      `${baseUrl}/api/v1/groups/discover/${privateGroup.id}/completion-leaderboard?${boardQuery}`,
    );
    expect(privateBoard.status).toBe(404);
    const publicFeed = await fetch(`${baseUrl}/api/v1/groups/discover/${visible.id}/checkins/feed`);
    expect(publicFeed.status).toBe(200);
    const privateFeed = await fetch(
      `${baseUrl}/api/v1/groups/discover/${privateGroup.id}/checkins/feed`,
    );
    expect(privateFeed.status).toBe(404);
    const members = await fetch(`${baseUrl}/api/v1/groups/${visible.id}/members`);
    expect(members.status).toBe(403);
    const mine = await fetch(`${baseUrl}/api/v1/groups/mine`);
    expect(mine.status).toBe(403);
  });

  it('validates management routes, role checks and confirmation', async () => {
    const owner = randomUUID();
    const member = randomUUID();
    users.push(owner, member);
    await db.user.createMany({
      data: [
        { id: owner, openid: `api-${owner}` },
        { id: member, openid: `api-${member}` },
      ],
    });
    const created = await fetch(`${baseUrl}/api/v1/groups`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-test-user': owner,
        'idempotency-key': `group-${randomUUID()}`,
      },
      body: JSON.stringify({
        name: '管理协议群',
        visibility: 'DISCOVERABLE',
        joinPolicy: 'DIRECT',
      }),
    });
    expect(created.status).toBe(201);
    const groupId = ((await created.json()) as { data: { id: string } }).data.id;
    groups.push(groupId);
    const joined = await fetch(`${baseUrl}/api/v1/groups/${groupId}/applications`, {
      method: 'POST',
      headers: { 'x-test-user': member },
    });
    expect(joined.status).toBe(200);
    const denied = await fetch(`${baseUrl}/api/v1/groups/${groupId}/admins/${owner}`, {
      method: 'PUT',
      headers: { 'x-test-user': member },
    });
    expect(denied.status).toBe(403);
    const unconfirmed = await fetch(`${baseUrl}/api/v1/groups/${groupId}/transfer-owner`, {
      method: 'POST',
      headers: { 'x-test-user': owner, 'content-type': 'application/json' },
      body: JSON.stringify({ targetUserId: member, confirm: false }),
    });
    expect(unconfirmed.status).toBe(400);
    expect(((await unconfirmed.json()) as { code: string }).code).toBe('VALIDATION_FAILED');
    const transferred = await fetch(`${baseUrl}/api/v1/groups/${groupId}/transfer-owner`, {
      method: 'POST',
      headers: { 'x-test-user': owner, 'content-type': 'application/json' },
      body: JSON.stringify({ targetUserId: member, confirm: true }),
    });
    expect(transferred.status).toBe(200);
    expect(((await transferred.json()) as { data: { ownerId: string } }).data.ownerId).toBe(member);
    const removed = await fetch(`${baseUrl}/api/v1/groups/${groupId}/members/${owner}`, {
      method: 'DELETE',
      headers: { 'x-test-user': member },
    });
    expect(removed.status).toBe(200);
    const logs = await fetch(`${baseUrl}/api/v1/groups/${groupId}/management-logs`, {
      headers: { 'x-test-user': member },
    });
    expect(logs.status).toBe(200);
    const dissolved = await fetch(`${baseUrl}/api/v1/groups/${groupId}/dissolve`, {
      method: 'POST',
      headers: { 'x-test-user': member, 'content-type': 'application/json' },
      body: JSON.stringify({ confirm: true }),
    });
    expect(dissolved.status).toBe(200);
    expect(((await dissolved.json()) as { data: { groupStatus: string } }).data.groupStatus).toBe(
      'DISSOLVED',
    );
  });
});
