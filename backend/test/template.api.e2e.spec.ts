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
import { GroupActivityAccessService } from '../src/modules/group/group-activity-access.service';
import { GroupService } from '../src/modules/group/group.service';
import { ActivityRulePolicy } from '../src/modules/activity/activity-rule.policy';
import { ActivityService } from '../src/modules/activity/activity.service';
import { TemplateController } from '../src/modules/template/template.controller';
import { TemplateService } from '../src/modules/template/template.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';
import { allowContentSafety } from './content-safety.stub';

const db = new PrismaClient();
@Module({
  controllers: [TemplateController],
  providers: [
    TemplateService,
    { provide: ContentSafetyService, useValue: allowContentSafety },
    { provide: ContentSafetyDraftService, useValue: {} },
    { provide: ConfigService, useValue: { get: () => undefined } },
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
class TemplateApiTestModule {}

describe('M2-BE-07 template API', () => {
  const users: string[] = [],
    templates: string[] = [],
    activities: string[] = [];
  let baseUrl = '',
    close: (() => Promise<void>) | undefined;
  beforeAll(async () => {
    await db.$connect();
    const module = await Test.createTestingModule({ imports: [TemplateApiTestModule] })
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
    const ids = [...templates, ...activities];
    const eventIds = (
      await db.outboxEvent.findMany({ where: { aggregateId: { in: ids } }, select: { id: true } })
    ).map((x) => x.id);
    await db.processedEvent.deleteMany({ where: { eventId: { in: eventIds } } });
    await db.outboxEvent.deleteMany({ where: { aggregateId: { in: ids } } });
    await db.auditLog.deleteMany({ where: { actorId: { in: users } } });
    await db.activityMember.deleteMany({ where: { activityId: { in: activities } } });
    await db.activityRule.deleteMany({ where: { activityId: { in: activities } } });
    await db.userActivityDailyStat.deleteMany({ where: { activityId: { in: activities } } });
    await db.userActivityMonthlyStat.deleteMany({ where: { activityId: { in: activities } } });
    await db.userActivityYearlyStat.deleteMany({ where: { activityId: { in: activities } } });
    await db.userGlobalStat.deleteMany({ where: { userId: { in: users } } });
    await db.activity.deleteMany({ where: { id: { in: activities } } });
    await db.activityTemplate.deleteMany({ where: { id: { in: templates } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await close?.();
    await db.$disconnect();
  });
  it('validates input, hides private templates and creates a draft via POST', async () => {
    const owner = randomUUID(),
      outsider = randomUUID();
    users.push(owner, outsider);
    await db.user.createMany({
      data: [
        { id: owner, openid: `template-api-${owner}` },
        { id: outsider, openid: `template-api-${outsider}` },
      ],
    });
    const url = `${baseUrl}/api/v1/activity-templates`;
    const headers = {
      'x-test-user': owner,
      'content-type': 'application/json',
      'idempotency-key': 'template-api-create',
    };
    expect((await fetch(url)).status).toBe(403);
    expect((await fetch(`${baseUrl}/api/v1/template-categories`, { headers })).status).toBe(200);
    const body = {
      scope: 'PERSONAL',
      categoryId: '00000000-0000-4000-8000-000000000103',
      activityType: 'CHECKIN',
      name: '接口模板',
      titleTemplate: '接口活动',
    };
    expect(
      (
        await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify({ ...body, activityType: 'BAD' }),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(url, {
          method: 'POST',
          headers: { 'x-test-user': owner, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
      ).status,
    ).toBe(400);
    const created = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
    expect(created.status).toBe(201);
    const template = ((await created.json()) as { data: { id: string } }).data;
    templates.push(template.id);
    expect(template).not.toHaveProperty('creationHash');
    expect(template).not.toHaveProperty('creationKey');
    expect(
      (await fetch(`${url}/${template.id}`, { headers: { 'x-test-user': outsider } })).status,
    ).toBe(404);
    expect(
      (
        await fetch(`${url}/${template.id}/update`, {
          method: 'POST',
          headers: { 'x-test-user': outsider, 'content-type': 'application/json' },
          body: JSON.stringify({ name: '越权' }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await fetch(`${url}/${template.id}/create-activity`, {
          method: 'POST',
          headers: { ...headers, 'idempotency-key': 'template-api-missing-days' },
          body: '{}',
        })
      ).status,
    ).toBe(400);
    const useBody = JSON.stringify({ targetCheckinDays: 14 });
    const used = await fetch(`${url}/${template.id}/create-activity`, {
      method: 'POST',
      headers: { ...headers, 'idempotency-key': 'template-api-use' },
      body: useBody,
    });
    expect(used.status).toBe(200);
    const draft = ((await used.json()) as {
      data: { id: string; status: string; targetCheckinDays: number };
    }).data;
    activities.push(draft.id);
    expect(draft.status).toBe('DRAFT');
    expect(draft.targetCheckinDays).toBe(14);
    expect(
      (
        await fetch(`${url}/${template.id}/create-activity`, {
          method: 'POST',
          headers: { ...headers, 'idempotency-key': 'template-api-use' },
          body: useBody,
        })
      ).status,
    ).toBe(200);
    expect(
      (await db.activityTemplate.findUniqueOrThrow({ where: { id: template.id } })).usageCount,
    ).toBe(1);
    expect((await fetch(`${url}?page=0`, { headers })).status).toBe(400);
    expect(
      (
        await fetch(`${url}/${template.id}/archive`, {
          method: 'POST',
          headers: { 'x-test-user': outsider },
        })
      ).status,
    ).toBe(404);
  });
});
