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
import { AccessGuard } from '../src/modules/auth/access.guard';
import { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';
import { GroupActivityAccessService } from '../src/modules/group/group-activity-access.service';
import { GroupService } from '../src/modules/group/group.service';
import { ActivityController } from '../src/modules/activity/activity.controller';
import { ActivityRulePolicy } from '../src/modules/activity/activity-rule.policy';
import { ActivityService } from '../src/modules/activity/activity.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';

const db = new PrismaClient();
@Module({
  controllers: [ActivityController],
  providers: [
    { provide: ConfigService, useValue: { get: () => 'off' } },
    { provide: ContentSafetyDraftService, useValue: {} },
    {
      provide: ContentSafetyService,
      useValue: { assertTextAllowed: jest.fn().mockResolvedValue(undefined) },
    },
    ActivityService,
    ActivityRulePolicy,
    GroupActivityAccessService,
    GroupService,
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
class ActivityApiTestModule {}

describe('M2-BE-03 activity API', () => {
  const users: string[] = [];
  const activities: string[] = [];
  let baseUrl = '';
  let close: (() => Promise<void>) | undefined;

  beforeAll(async () => {
    await db.$connect();
    const module = await Test.createTestingModule({ imports: [ActivityApiTestModule] })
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
    const eventIds = (
      await db.outboxEvent.findMany({
        where: { aggregateId: { in: activities } },
        select: { id: true },
      })
    ).map((event) => event.id);
    await db.processedEvent.deleteMany({ where: { eventId: { in: eventIds } } });
    await db.outboxEvent.deleteMany({ where: { aggregateId: { in: activities } } });
    await db.auditLog.deleteMany({
      where: { targetType: 'Activity', targetId: { in: activities } },
    });
    await db.activityMember.deleteMany({ where: { activityId: { in: activities } } });
    await db.activityRule.deleteMany({ where: { activityId: { in: activities } } });
    await db.userActivityDailyStat.deleteMany({ where: { activityId: { in: activities } } });
    await db.userActivityMonthlyStat.deleteMany({ where: { activityId: { in: activities } } });
    await db.userActivityYearlyStat.deleteMany({ where: { activityId: { in: activities } } });
    await db.userGlobalStat.deleteMany({ where: { userId: { in: users } } });
    await db.activity.deleteMany({ where: { id: { in: activities } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await close?.();
    await db.$disconnect();
  });

  it('validates, authenticates, hides resources and handles retry and lifecycle', async () => {
    const owner = randomUUID();
    const outsider = randomUUID();
    users.push(owner, outsider);
    await db.user.createMany({
      data: [
        { id: owner, openid: `activity-api-${owner}` },
        { id: outsider, openid: `activity-api-${outsider}` },
      ],
    });
    const url = `${baseUrl}/api/v1/activities`;
    expect((await fetch(url)).status).toBe(403);
    const headers = {
      'x-test-user': owner,
      'content-type': 'application/json',
      'idempotency-key': 'activity-api-key',
    };
    const invalid = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ type: 'CHECKIN', title: 'x', timezone: 'Invalid/Timezone' }),
    });
    expect(invalid.status).toBe(400);
    const suppliedTimezone = await fetch(url, {
      method: 'POST',
      headers: { ...headers, 'idempotency-key': 'activity-api-key-tz' },
      body: JSON.stringify({ type: 'CHECKIN', title: '阅读活动时区', timezone: 'Asia/Shanghai' }),
    });
    expect(suppliedTimezone.status).toBe(201);
    const suppliedData = (await suppliedTimezone.json()) as {
      data: { id: string; timezone: string };
    };
    expect(suppliedData.data.timezone).toBe('Asia/Shanghai');
    activities.push(suppliedData.data.id);
    const payload = JSON.stringify({ type: 'CHECKIN', title: '阅读活动' });
    const created = await fetch(url, { method: 'POST', headers, body: payload });
    expect(created.status).toBe(201);
    const createdData = (await created.json()) as { data: { id: string; timezone: string } };
    expect(createdData.data.timezone).toBe('Asia/Shanghai');
    const id = createdData.data.id;
    activities.push(id);
    const retry = await fetch(url, { method: 'POST', headers, body: payload });
    expect(((await retry.json()) as { data: { id: string } }).data.id).toBe(id);
    expect(
      (
        await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify({ type: 'CHECKIN', title: '另一活动' }),
        })
      ).status,
    ).toBe(409);
    expect((await fetch(`${url}/${id}`, { headers: { 'x-test-user': outsider } })).status).toBe(
      404,
    );
    const edit = await fetch(`${url}/${id}/update`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ title: '已修改草稿', rules: { dailySubmissionLimit: 2 } }),
    });
    expect(edit.status).toBe(200);
    expect(((await edit.json()) as { data: { title: string } }).data.title).toBe('已修改草稿');
    expect(
      (
        await fetch(`${url}/${id}/update`, {
          method: 'POST',
          headers: { 'x-test-user': outsider, 'content-type': 'application/json' },
          body: JSON.stringify({ title: '越权修改' }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await fetch(`${url}/${id}/publish`, {
          method: 'POST',
          headers: { 'x-test-user': outsider },
        })
      ).status,
    ).toBe(404);
    expect(
      (await fetch(`${url}/${id}/end`, { method: 'POST', headers: { 'x-test-user': owner } }))
        .status,
    ).toBe(409);
    expect(
      (await fetch(`${url}/${id}/publish`, { method: 'POST', headers: { 'x-test-user': owner } }))
        .status,
    ).toBe(200);
    expect(
      (
        await fetch(`${url}/${id}/update`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ rules: { dailySubmissionLimit: 2 } }),
        })
      ).status,
    ).toBe(409);
    expect(
      (await fetch(`${url}/${id}/end`, { method: 'POST', headers: { 'x-test-user': owner } }))
        .status,
    ).toBe(200);
    expect(
      (await fetch(`${url}/${id}/archive`, { method: 'POST', headers: { 'x-test-user': owner } }))
        .status,
    ).toBe(200);
    expect((await fetch(`${url}?page=0`, { headers: { 'x-test-user': owner } })).status).toBe(400);
  });
});
