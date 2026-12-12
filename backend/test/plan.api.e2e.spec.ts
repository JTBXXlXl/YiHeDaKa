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
    const ids = [...planIds, groupId];
    const events = (
      await db.outboxEvent.findMany({ where: { aggregateId: { in: ids } }, select: { id: true } })
    ).map((row) => row.id);
    await db.processedEvent.deleteMany({ where: { eventId: { in: events } } });
    await db.outboxEvent.deleteMany({ where: { aggregateId: { in: ids } } });
    await db.auditLog.deleteMany({ where: { targetType: 'Plan', targetId: { in: planIds } } });
    await db.plan.deleteMany({ where: { id: { in: planIds } } });
    await db.groupMember.deleteMany({ where: { groupId } });
    await db.group.delete({ where: { id: groupId } });
    await db.user.deleteMany({ where: { id: { in: [owner, member, outsider] } } });
    await close();
    await db.$disconnect();
  });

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
});
