import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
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
import { GroupPlanController, PlanController } from '../src/modules/plan/plan.controller';
import { PlanService } from '../src/modules/plan/plan.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';
import { allowContentSafety } from './content-safety.stub';

const db = new PrismaClient();
@Module({
  controllers: [GroupPlanController, PlanController],
  providers: [
    { provide: ContentSafetyService, useValue: allowContentSafety },
    { provide: ContentSafetyDraftService, useValue: {} },
    PlanService,
    AuditService,
    OutboxService,
    { provide: PrismaService, useValue: db },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: ApiResponseInterceptor },
  ],
})
class PlanApiTestModule {}

describe('M12-BE-03 plan HTTP API', () => {
  let baseUrl = '';
  let close: () => Promise<void>;
  const owner = randomUUID();
  const member = randomUUID();
  const outsider = randomUUID();
  const groupId = randomUUID();
  const planIds: string[] = [];
  const activityIds: string[] = [];

  beforeAll(async () => {
    await db.$connect();
    await db.user.createMany({
      data: [owner, member, outsider].map((id) => ({ id, openid: `plan-api-${id}` })),
    });
    await db.group.create({ data: { id: groupId, ownerId: owner, name: '计划接口圈' } });
    await db.groupMember.createMany({
      data: [
        { groupId, userId: owner, role: 'OWNER' },
        { groupId, userId: member },
      ],
    });
    const module = await Test.createTestingModule({ imports: [PlanApiTestModule] })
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
    const ids = [...planIds, ...activityIds, groupId];
    const events = (
      await db.outboxEvent.findMany({ where: { aggregateId: { in: ids } }, select: { id: true } })
    ).map((row) => row.id);
    await db.processedEvent.deleteMany({ where: { eventId: { in: events } } });
    await db.outboxEvent.deleteMany({ where: { aggregateId: { in: ids } } });
    await db.auditLog.deleteMany({
      where: {
        OR: [
          { targetType: 'Plan', targetId: { in: planIds } },
          { targetType: 'Activity', targetId: { in: activityIds } },
        ],
      },
    });
    await db.planTaskChange.deleteMany({ where: { activityId: { in: activityIds } } });
    await db.planRuleVersion.deleteMany({ where: { planId: { in: planIds } } });
    await db.activityMember.deleteMany({ where: { activityId: { in: activityIds } } });
    await db.activityRule.deleteMany({ where: { activityId: { in: activityIds } } });
    await db.activity.deleteMany({ where: { id: { in: activityIds } } });
    await db.plan.deleteMany({ where: { id: { in: planIds } } });
    await db.groupMember.deleteMany({ where: { groupId } });
    await db.group.delete({ where: { id: groupId } });
    await db.user.deleteMany({ where: { id: { in: [owner, member, outsider] } } });
    await close();
    await db.$disconnect();
  });

  async function seedCheckinActivity(title: string) {
    const id = randomUUID();
    await db.activity.create({
      data: {
        id,
        ownerId: owner,
        groupId,
        type: 'CHECKIN',
        title,
        timezone: 'Asia/Shanghai',
        startAt: new Date(Date.now() - 86_400_000),
        endAt: new Date(Date.now() + 30 * 86_400_000),
        targetCheckinDays: 30,
        status: 'PUBLISHED',
        publishedAt: new Date(),
        rule: { create: { frequencyType: 'DAILY', contentRule: {} } },
        members: {
          create: {
            userId: owner,
            role: 'OWNER',
            status: 'ACTIVE',
            joinedAt: new Date(),
          },
        },
      },
    });
    activityIds.push(id);
    return id;
  }

  it('validates requests and exposes published plans only to active group members', async () => {
    const invalid = await fetch(`${baseUrl}/api/v1/groups/${groupId}/plans`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-test-user': owner,
        'idempotency-key': `plan-${randomUUID()}`,
      },
      body: JSON.stringify({ name: '有效名称', startDate: '2026-02-30' }),
    });
    expect(invalid.status).toBe(400);
    const key = `plan-${randomUUID()}`;
    const body = {
      name: '晨间阅读',
      startDate: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10),
    };
    const create = () =>
      fetch(`${baseUrl}/api/v1/groups/${groupId}/plans`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-test-user': owner,
          'idempotency-key': key,
        },
        body: JSON.stringify(body),
      });
    const created = await create();
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as { data: { id: string } };
    planIds.push(createdBody.data.id);
    expect(((await (await create()).json()) as { data: { id: string } }).data.id).toBe(
      createdBody.data.id,
    );
    const memberDraft = await fetch(`${baseUrl}/api/v1/plans/${createdBody.data.id}`, {
      headers: { 'x-test-user': member },
    });
    expect(memberDraft.status).toBe(404);
    const published = await fetch(`${baseUrl}/api/v1/plans/${createdBody.data.id}/publish`, {
      method: 'POST',
      headers: { 'x-test-user': owner },
    });
    expect(published.status).toBe(200);
    const list = await fetch(`${baseUrl}/api/v1/groups/${groupId}/plans?page=1&pageSize=20`, {
      headers: { 'x-test-user': member },
    });
    expect(list.status).toBe(200);
    expect(((await list.json()) as { data: { total: number } }).data.total).toBe(1);
    const hidden = await fetch(`${baseUrl}/api/v1/groups/${groupId}/plans`, {
      headers: { 'x-test-user': outsider },
    });
    expect(hidden.status).toBe(404);
  });

  it('paginates plan lists with default pageSize 20 and rejects pageSize over 100 (B3-29)', async () => {
    const startDate = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    for (let i = 0; i < 3; i += 1) {
      const created = await fetch(`${baseUrl}/api/v1/groups/${groupId}/plans`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-test-user': owner,
          'idempotency-key': `plan-page-${randomUUID()}`,
        },
        body: JSON.stringify({ name: `分页计划${i}`, startDate }),
      });
      expect(created.status).toBe(201);
      const planId = ((await created.json()) as { data: { id: string } }).data.id;
      planIds.push(planId);
      expect(
        (
          await fetch(`${baseUrl}/api/v1/plans/${planId}/publish`, {
            method: 'POST',
            headers: { 'x-test-user': owner },
          })
        ).status,
      ).toBe(200);
    }
    const page1 = await fetch(`${baseUrl}/api/v1/groups/${groupId}/plans?page=1&pageSize=2`, {
      headers: { 'x-test-user': member },
    });
    expect(page1.status).toBe(200);
    const page1Body = (await page1.json()) as {
      data: { items: { id: string }[]; total: number; page: number; pageSize: number };
    };
    expect(page1Body.data.page).toBe(1);
    expect(page1Body.data.pageSize).toBe(2);
    expect(page1Body.data.items).toHaveLength(2);
    expect(page1Body.data.total).toBeGreaterThanOrEqual(3);
    const page2 = await fetch(`${baseUrl}/api/v1/groups/${groupId}/plans?page=2&pageSize=2`, {
      headers: { 'x-test-user': member },
    });
    expect(page2.status).toBe(200);
    const page2Body = (await page2.json()) as {
      data: { items: { id: string }[]; total: number };
    };
    expect(page2Body.data.items.length).toBeGreaterThanOrEqual(1);
    expect(page2Body.data.total).toBe(page1Body.data.total);
    const page1Ids = new Set(page1Body.data.items.map((row) => row.id));
    for (const row of page2Body.data.items) expect(page1Ids.has(row.id)).toBe(false);
    const oversized = await fetch(`${baseUrl}/api/v1/groups/${groupId}/plans?page=1&pageSize=101`, {
      headers: { 'x-test-user': member },
    });
    expect(oversized.status).toBe(400);
    const defaults = await fetch(`${baseUrl}/api/v1/groups/${groupId}/plans`, {
      headers: { 'x-test-user': member },
    });
    expect(defaults.status).toBe(200);
    expect(
      ((await defaults.json()) as { data: { page: number; pageSize: number } }).data,
    ).toMatchObject({ page: 1, pageSize: 20 });
  });

  it('binds tasks, rejects closed unbind and rejects bind after plan ends', async () => {
    const createRes = await fetch(`${baseUrl}/api/v1/groups/${groupId}/plans`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-test-user': owner,
        'idempotency-key': `plan-bind-${randomUUID()}`,
      },
      body: JSON.stringify({
        name: '绑定联调计划',
        startDate: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10),
      }),
    });
    expect(createRes.status).toBe(201);
    const planId = ((await createRes.json()) as { data: { id: string } }).data.id;
    planIds.push(planId);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/plans/${planId}/publish`, {
          method: 'POST',
          headers: { 'x-test-user': owner },
        })
      ).status,
    ).toBe(200);

    const activityId = await seedCheckinActivity('HTTP 绑定任务');
    const bindUrl = `${baseUrl}/api/v1/plans/${planId}/tasks/${activityId}/bind`;
    const unbindUrl = `${baseUrl}/api/v1/plans/${planId}/tasks/${activityId}/unbind`;
    const headers = {
      'content-type': 'application/json',
      'x-test-user': owner,
    };

    expect(
      (await fetch(bindUrl, { method: 'POST', headers, body: JSON.stringify({}) })).status,
    ).toBe(200);
    expect((await db.activity.findUniqueOrThrow({ where: { id: activityId } })).planId).toBe(
      planId,
    );
    expect(
      (
        await fetch(bindUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify({ requiredInPlan: true }),
        })
      ).status,
    ).toBe(200);
    expect(
      (await db.activity.findUniqueOrThrow({ where: { id: activityId } })).requiredInPlan,
    ).toBe(false);

    const requiredUrl = `${baseUrl}/api/v1/plans/${planId}/tasks/${activityId}/required`;
    expect(
      (
        await fetch(requiredUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify({ requiredInPlan: true }),
        })
      ).status,
    ).toBe(200);
    expect(
      (await db.activity.findUniqueOrThrow({ where: { id: activityId } })).requiredInPlan,
    ).toBe(false);
    expect(
      (
        await fetch(requiredUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify({ requiredInPlan: false }),
        })
      ).status,
    ).toBe(200);
    expect(
      (await db.activity.findUniqueOrThrow({ where: { id: activityId } })).requiredInPlan,
    ).toBe(false);

    expect(
      (
        await fetch(bindUrl, {
          method: 'POST',
          headers: { ...headers, 'x-test-user': member },
          body: '{}',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(bindUrl, {
          method: 'POST',
          headers: { ...headers, 'x-test-user': outsider },
          body: '{}',
        })
      ).status,
    ).toBe(404);

    expect(
      (await fetch(unbindUrl, { method: 'POST', headers: { 'x-test-user': owner } })).status,
    ).toBe(404);
    expect((await db.activity.findUniqueOrThrow({ where: { id: activityId } })).planId).toBe(
      planId,
    );
    expect(
      (await fetch(unbindUrl, { method: 'POST', headers: { 'x-test-user': owner } })).status,
    ).toBe(404);

    expect(
      (await fetch(bindUrl, { method: 'POST', headers, body: JSON.stringify({}) })).status,
    ).toBe(200);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/plans/${planId}/end`, {
          method: 'POST',
          headers: { 'x-test-user': owner },
        })
      ).status,
    ).toBe(200);
    expect(
      (await fetch(bindUrl, { method: 'POST', headers, body: JSON.stringify({}) })).status,
    ).toBe(409);
    expect(
      (await fetch(unbindUrl, { method: 'POST', headers: { 'x-test-user': owner } })).status,
    ).toBe(404);

    const otherActivityId = await seedCheckinActivity('结束态再绑');
    expect(
      (
        await fetch(`${baseUrl}/api/v1/plans/${planId}/tasks/${otherActivityId}/bind`, {
          method: 'POST',
          headers,
          body: '{}',
        })
      ).status,
    ).toBe(409);

    const draftPlanRes = await fetch(`${baseUrl}/api/v1/groups/${groupId}/plans`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-test-user': owner,
        'idempotency-key': `plan-reject-${randomUUID()}`,
      },
      body: JSON.stringify({
        name: '拒绝绑定矩阵',
        startDate: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10),
      }),
    });
    expect(draftPlanRes.status).toBe(201);
    const draftPlanId = ((await draftPlanRes.json()) as { data: { id: string } }).data.id;
    planIds.push(draftPlanId);

    const signinId = randomUUID();
    await db.activity.create({
      data: {
        id: signinId,
        ownerId: owner,
        groupId,
        type: 'SIGNIN',
        title: '签到不可入计划',
        timezone: 'Asia/Shanghai',
        startAt: new Date(Date.now() - 86_400_000),
        endAt: new Date(Date.now() + 30 * 86_400_000),
        targetCheckinDays: 7,
        status: 'PUBLISHED',
        publishedAt: new Date(),
        rule: { create: { frequencyType: 'DAILY', contentRule: {} } },
        members: {
          create: { userId: owner, role: 'OWNER', status: 'ACTIVE', joinedAt: new Date() },
        },
      },
    });
    activityIds.push(signinId);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/plans/${draftPlanId}/tasks/${signinId}/bind`, {
          method: 'POST',
          headers,
          body: '{}',
        })
      ).status,
    ).toBe(400);

    const foreignGroupId = randomUUID();
    const foreignOwner = randomUUID();
    await db.user.create({ data: { id: foreignOwner, openid: `plan-api-fg-${foreignOwner}` } });
    await db.group.create({
      data: { id: foreignGroupId, ownerId: foreignOwner, name: '外圈' },
    });
    await db.groupMember.create({
      data: { groupId: foreignGroupId, userId: foreignOwner, role: 'OWNER' },
    });
    const foreignActivityId = randomUUID();
    await db.activity.create({
      data: {
        id: foreignActivityId,
        ownerId: foreignOwner,
        groupId: foreignGroupId,
        type: 'CHECKIN',
        title: '跨圈任务',
        timezone: 'Asia/Shanghai',
        startAt: new Date(Date.now() - 86_400_000),
        endAt: new Date(Date.now() + 30 * 86_400_000),
        targetCheckinDays: 7,
        status: 'PUBLISHED',
        publishedAt: new Date(),
        rule: { create: { frequencyType: 'DAILY', contentRule: {} } },
        members: {
          create: {
            userId: foreignOwner,
            role: 'OWNER',
            status: 'ACTIVE',
            joinedAt: new Date(),
          },
        },
      },
    });
    activityIds.push(foreignActivityId);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/plans/${draftPlanId}/tasks/${foreignActivityId}/bind`, {
          method: 'POST',
          headers,
          body: '{}',
        })
      ).status,
    ).toBe(400);

    await db.activityMember.deleteMany({ where: { activityId: foreignActivityId } });
    await db.activityRule.deleteMany({ where: { activityId: foreignActivityId } });
    await db.activity.delete({ where: { id: foreignActivityId } });
    activityIds.splice(activityIds.indexOf(foreignActivityId), 1);
    await db.groupMember.deleteMany({ where: { groupId: foreignGroupId } });
    await db.group.delete({ where: { id: foreignGroupId } });
    await db.user.delete({ where: { id: foreignOwner } });
  });
});
