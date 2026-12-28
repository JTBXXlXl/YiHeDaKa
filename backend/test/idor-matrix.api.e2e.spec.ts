import 'dotenv/config';
import { allowContentSafety } from './content-safety.stub';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';
import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { GroupJoinPolicy, GroupVisibility, PrismaClient } from '@prisma/client';
import type { NextFunction, Response } from 'express';
import { ApiExceptionFilter } from '../src/common/http/api-exception.filter';
import { ApiResponseInterceptor } from '../src/common/http/api-response.interceptor';
import { API_GLOBAL_PREFIX } from '../src/common/http/api-paths';
import { RequestIdMiddleware, type RequestWithId } from '../src/common/http/request-id.middleware';
import { createValidationPipe } from '../src/common/http/validation.pipe';
import { ErrorCode } from '../src/common/errors/error-codes';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { AccessGuard } from '../src/modules/auth/access.guard';
import type { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';
import { GroupController } from '../src/modules/group/group.controller';
import { GroupLeaderboardService } from '../src/modules/group/group-leaderboard.service';
import { GroupService } from '../src/modules/group/group.service';

const db = new PrismaClient();
const avatars = {
  present: (value: string | null | undefined) => Promise.resolve(value ?? null),
  presentMany: (values: Array<string | null>) => Promise.resolve(values),
} as AvatarUrlPresenter;
const groups = new GroupService(
  db as unknown as PrismaService,
  new AuditService(db as unknown as PrismaService),
  new OutboxService(db as unknown as PrismaService),
  avatars,
  allowContentSafety,
);

@Module({
  controllers: [GroupController],
  providers: [
    { provide: ContentSafetyDraftService, useValue: {} },
    { provide: GroupService, useValue: groups },
    { provide: GroupLeaderboardService, useValue: { query: jest.fn() } },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: ApiResponseInterceptor },
  ],
})
class IdorGroupApiModule {}

describe('M8-BE-01 IDOR HTTP envelope', () => {
  const ownerId = randomUUID();
  const outsiderId = randomUUID();
  const unknownId = randomUUID();
  let groupId = '';
  let baseUrl = '';
  let close: () => Promise<void>;

  beforeAll(async () => {
    await db.$connect();
    await db.user.createMany({
      data: [
        { id: ownerId, openid: `m8-http-${ownerId}` },
        { id: outsiderId, openid: `m8-http-${outsiderId}` },
      ],
    });
    const module = await Test.createTestingModule({ imports: [IdorGroupApiModule] })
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

    const created = await groups.create(
      ownerId,
      {
        name: 'M8 HTTP IDOR',
        visibility: GroupVisibility.PRIVATE,
        joinPolicy: GroupJoinPolicy.APPROVAL,
      },
      `req-${randomUUID()}`,
      `g-${randomUUID()}`,
    );
    groupId = created.id;
  });

  afterAll(async () => {
    if (groupId) {
      await db.auditLog.deleteMany({ where: { actorId: { in: [ownerId, outsiderId] } } });
      await db.outboxEvent.deleteMany({ where: { aggregateId: groupId } });
      await db.groupMember.deleteMany({ where: { groupId } });
      await db.group.deleteMany({ where: { id: groupId } });
    }
    await db.user.deleteMany({ where: { id: { in: [ownerId, outsiderId] } } });
    if (close) await close();
    await db.$disconnect();
  });

  it('returns 403 without auth; private outsider gets GROUP_INVITE_REQUIRED; forged id stays 404', async () => {
    expect((await fetch(`${baseUrl}/api/v1/groups/${groupId}`)).status).toBe(403);

    const outsiderReal = await fetch(`${baseUrl}/api/v1/groups/${groupId}`, {
      headers: { 'x-test-user': outsiderId },
    });
    const outsiderFake = await fetch(`${baseUrl}/api/v1/groups/${unknownId}`, {
      headers: { 'x-test-user': outsiderId },
    });
    expect(outsiderReal.status).toBe(403);
    expect(outsiderFake.status).toBe(404);
    const realBody = (await outsiderReal.json()) as { code?: string };
    const fakeBody = (await outsiderFake.json()) as { code?: string };
    expect(realBody.code).toBe(ErrorCode.GROUP_INVITE_REQUIRED);
    expect(fakeBody.code).toBe(ErrorCode.RESOURCE_NOT_FOUND);

    const patch = await fetch(`${baseUrl}/api/v1/groups/${groupId}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        'x-test-user': outsiderId,
      },
      body: JSON.stringify({ name: '篡改' }),
    });
    expect(patch.status).toBe(404);
    expect(((await patch.json()) as { code?: string }).code).toBe(ErrorCode.RESOURCE_NOT_FOUND);
  });
});
