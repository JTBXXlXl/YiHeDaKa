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
import { BookFeatureDisabledGuard } from '../src/modules/book/book-feature-disabled.guard';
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
    BookFeatureDisabledGuard,
    { provide: PrismaService, useValue: db },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: ApiResponseInterceptor },
  ],
})
class TestModule {}

describe('M8 staff books shutdown (was M9-BE-05 catalog)', () => {
  const superId = randomUUID();
  let baseUrl: string;
  let close: () => Promise<void>;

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
    await db.platformUserRole.deleteMany({ where: { userId: superId } });
    await db.user.delete({ where: { id: superId } });
    await db.$disconnect();
  });

  it('returns 404 RESOURCE_NOT_FOUND for staff catalog (full book shutdown)', async () => {
    const url = `${baseUrl}/api/v1/staff/books/catalog`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'x-test-user': superId,
        'content-type': 'application/json',
        'idempotency-key': `catalog-${randomUUID()}`,
      },
      body: JSON.stringify({ title: '平台系统书' }),
    });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe('RESOURCE_NOT_FOUND');
  });
});
