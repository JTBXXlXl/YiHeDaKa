import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import type { NextFunction, Response } from 'express';
import { API_GLOBAL_PREFIX } from '../src/common/http/api-paths';
import { ApiExceptionFilter } from '../src/common/http/api-exception.filter';
import { ApiResponseInterceptor } from '../src/common/http/api-response.interceptor';
import { RequestIdMiddleware, type RequestWithId } from '../src/common/http/request-id.middleware';
import { createValidationPipe } from '../src/common/http/validation.pipe';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { AccessGuard } from '../src/modules/auth/access.guard';
import { StaffBooksController } from '../src/modules/book/staff-book.controller';
import { BookService } from '../src/modules/book/book.service';
import { PlatformRoleService } from '../src/modules/platform/platform-role.service';

const db = new PrismaClient();
@Module({
  controllers: [StaffBooksController],
  providers: [
    BookService,
    AuditService,
    PlatformRoleService,
    { provide: PrismaService, useValue: db },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: ApiResponseInterceptor },
  ],
})
class TestModule {}

describe('M9-BE-05 staff book catalog API', () => {
  const superId = randomUUID();
  let baseUrl: string;
  let close: () => Promise<void>;
  const bookIds: string[] = [];

  beforeAll(async () => {
    await db.$connect();
    await db.user.create({ data: { id: superId, openid: `staff-book-${superId}` } });
    await db.platformUserRole.create({
      data: { userId: superId, role: 'PLATFORM_SUPER' },
    });
    const module = await Test.createTestingModule({ imports: [TestModule] })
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
    app.use((req: RequestWithId, res: Response, next: NextFunction) =>
      middleware.use(req, res, next),
    );
    app.useGlobalPipes(createValidationPipe());
    app.setGlobalPrefix(API_GLOBAL_PREFIX);
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
    close = () => app.close();
  });

  afterAll(async () => {
    await close?.();
    await db.auditLog.deleteMany({ where: { targetType: 'Book', targetId: { in: bookIds } } });
    await db.book.deleteMany({ where: { id: { in: bookIds } } });
    await db.platformUserRole.deleteMany({ where: { userId: superId } });
    await db.user.delete({ where: { id: superId } });
    await db.$disconnect();
  });

  it('requires staff session and a stable creation key', async () => {
    const url = `${baseUrl}/api/v1/staff/books/catalog`;
    const key = `catalog-${randomUUID()}`;
    const body = JSON.stringify({ title: '平台系统书' });
    const noAuth = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': key },
      body,
    });
    expect(noAuth.status).toBe(403);
    const headers = {
      'x-test-user': superId,
      'content-type': 'application/json',
      'idempotency-key': key,
    };
    expect(
      (
        await fetch(url, {
          method: 'POST',
          headers: { 'x-test-user': superId, 'content-type': 'application/json' },
          body,
        })
      ).status,
    ).toBe(400);
    const first = await fetch(url, { method: 'POST', headers, body });
    expect(first.status).toBe(201);
    const firstData = (await first.json()) as { data: { id: string } };
    bookIds.push(firstData.data.id);
    const retry = (await (await fetch(url, { method: 'POST', headers, body })).json()) as {
      data: { id: string };
    };
    expect(retry.data.id).toBe(firstData.data.id);
    expect(
      (await fetch(url, { method: 'POST', headers, body: JSON.stringify({ title: '另一书' }) }))
        .status,
    ).toBe(409);
  });
});
