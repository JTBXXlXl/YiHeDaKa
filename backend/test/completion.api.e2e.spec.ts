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
import { AccessGuard } from '../src/modules/auth/access.guard';
import { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';
import { CompletionLeaderboardController } from '../src/modules/group/completion-leaderboard.controller';
import { CompletionLeaderboardService } from '../src/modules/group/completion-leaderboard.service';
import { PlanCompletionController } from '../src/modules/statistics/completion.controller';
import { CompletionFactService } from '../src/modules/statistics/completion-fact.service';
import { CompletionService } from '../src/modules/statistics/completion.service';
import { businessDateAt } from '../src/modules/statistics/completion-business-day';

const db = new PrismaClient();

@Module({
  controllers: [PlanCompletionController, CompletionLeaderboardController],
  providers: [
    CompletionService,
    CompletionFactService,
    CompletionLeaderboardService,
    AuditService,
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
class CompletionApiTestModule {}

describe('M14 plan completion + leaderboard HTTP', () => {
  const owner = randomUUID();
  const member = randomUUID();
  const outsider = randomUUID();
  const groupId = randomUUID();
  const planId = randomUUID();
  const foreignPlanId = randomUUID();
  const foreignGroupId = randomUUID();
  const today = businessDateAt(new Date(), 'Asia/Shanghai');
  let baseUrl = '';
  let close: () => Promise<void>;

  beforeAll(async () => {
    await db.$connect();
    await db.user.createMany({
      data: [owner, member, outsider].map((id) => ({ id, openid: `completion-api-${id}` })),
    });
    await db.group.create({
      data: {
        id: groupId,
        ownerId: owner,
        name: '计划完成榜圈',
        status: 'ACTIVE',
        members: {
          create: [
            { userId: owner, role: 'OWNER', status: 'ACTIVE' },
            { userId: member, role: 'MEMBER', status: 'ACTIVE' },
          ],
        },
      },
    });
    await db.group.create({
      data: {
        id: foreignGroupId,
        ownerId: outsider,
        name: '外圈',
        status: 'ACTIVE',
        members: { create: { userId: outsider, role: 'OWNER', status: 'ACTIVE' } },
      },
    });
    await db.plan.create({
      data: {
        id: planId,
        groupId,
        creatorId: owner,
        creationKey: `completion-api-${planId}`,
        creationHash: 'a'.repeat(64),
        name: '计划完成 HTTP',
        startDate: new Date(`${today}T00:00:00.000Z`),
        timezone: 'Asia/Shanghai',
        status: 'PUBLISHED',
        publishedAt: new Date(),
      },
    });
    await db.plan.create({
      data: {
        id: foreignPlanId,
        groupId: foreignGroupId,
        creatorId: outsider,
        creationKey: `completion-api-${foreignPlanId}`,
        creationHash: 'b'.repeat(64),
        name: '外圈计划',
        startDate: new Date(`${today}T00:00:00.000Z`),
        timezone: 'Asia/Shanghai',
        status: 'PUBLISHED',
        publishedAt: new Date(),
      },
    });

    const module = await Test.createTestingModule({ imports: [CompletionApiTestModule] })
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
    await db.plan.deleteMany({ where: { id: { in: [planId, foreignPlanId] } } });
    await db.groupMember.deleteMany({ where: { groupId: { in: [groupId, foreignGroupId] } } });
    await db.group.deleteMany({ where: { id: { in: [groupId, foreignGroupId] } } });
    await db.user.deleteMany({ where: { id: { in: [owner, member, outsider] } } });
    await close();
    await db.$disconnect();
  });

  function planBoardUrl(gid: string, pid: string) {
    return `${baseUrl}/api/v1/groups/${gid}/completion-leaderboard?scopeType=PLAN&scopeId=${pid}&metric=VALID_SUBMISSION_COUNT&periodType=ALL`;
  }

  it('serves plan completion for members and hides it from outsiders', async () => {
    const ok = await fetch(`${baseUrl}/api/v1/plans/${planId}/completion?date=${today}`, {
      headers: { 'x-test-user': member },
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({
      code: 'OK',
      data: {
        scopeType: 'PLAN',
        scopeId: planId,
        businessDate: today,
        state: 'NOT_REQUIRED',
      },
    });

    const badDate = await fetch(`${baseUrl}/api/v1/plans/${planId}/completion?date=not-a-day`, {
      headers: { 'x-test-user': member },
    });
    expect(badDate.status).toBe(400);

    const hidden = await fetch(`${baseUrl}/api/v1/plans/${planId}/completion`, {
      headers: { 'x-test-user': outsider },
    });
    expect(hidden.status).toBe(404);
    expect(((await hidden.json()) as { code: string }).code).toBe('RESOURCE_NOT_FOUND');

    expect(
      (
        await fetch(`${baseUrl}/api/v1/plans/${planId}/completion`, {
          headers: { 'x-test-user': member },
        })
      ).status,
    ).toBe(200);
  });

  it('serves plan-scoped completion leaderboard and rejects bad PLAN queries', async () => {
    const board = await fetch(planBoardUrl(groupId, planId), {
      headers: { 'x-test-user': owner },
    });
    expect(board.status).toBe(200);
    const body = (await board.json()) as {
      data: {
        metricVersion: number;
        scopeType: string;
        scopeId: string;
        items: Array<{ userId: string; value: number }>;
        total: number;
      };
    };
    expect(body.data).toMatchObject({
      metricVersion: 2,
      scopeType: 'PLAN',
      scopeId: planId,
      total: 2,
    });
    expect(body.data.items.map((item) => item.userId).sort()).toEqual([member, owner].sort());

    const missingScope = await fetch(
      `${baseUrl}/api/v1/groups/${groupId}/completion-leaderboard?scopeType=PLAN&metric=VALID_SUBMISSION_COUNT&periodType=ALL`,
      { headers: { 'x-test-user': owner } },
    );
    expect(missingScope.status).toBe(400);

    const cross = await fetch(planBoardUrl(groupId, foreignPlanId), {
      headers: { 'x-test-user': owner },
    });
    expect(cross.status).toBe(404);

    const outsiderBoard = await fetch(planBoardUrl(groupId, planId), {
      headers: { 'x-test-user': outsider },
    });
    expect(outsiderBoard.status).toBe(404);
  });

  it('hides plan completion and board after leave, and after dissolve', async () => {
    await db.groupMember.update({
      where: { groupId_userId: { groupId, userId: member } },
      data: { status: 'LEFT', leftAt: new Date() },
    });

    expect(
      (
        await fetch(`${baseUrl}/api/v1/plans/${planId}/completion`, {
          headers: { 'x-test-user': member },
        })
      ).status,
    ).toBe(404);
    expect(
      (await fetch(planBoardUrl(groupId, planId), { headers: { 'x-test-user': member } })).status,
    ).toBe(404);

    const ownerBoard = await fetch(planBoardUrl(groupId, planId), {
      headers: { 'x-test-user': owner },
    });
    expect(ownerBoard.status).toBe(200);
    const afterLeave = (await ownerBoard.json()) as {
      data: { items: Array<{ userId: string }>; total: number };
    };
    expect(afterLeave.data.total).toBe(1);
    expect(afterLeave.data.items.map((item) => item.userId)).toEqual([owner]);

    await db.group.update({
      where: { id: groupId },
      data: { status: 'DISSOLVED' },
    });
    expect(
      (
        await fetch(`${baseUrl}/api/v1/plans/${planId}/completion`, {
          headers: { 'x-test-user': owner },
        })
      ).status,
    ).toBe(404);
    expect(
      (await fetch(planBoardUrl(groupId, planId), { headers: { 'x-test-user': owner } })).status,
    ).toBe(404);
  });
});
