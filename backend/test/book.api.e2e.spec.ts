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
import {
  BookController,
  BookShelfController,
  ActivityBooksController,
} from '../src/modules/book/book.controller';
import { BookService } from '../src/modules/book/book.service';
import { BookFeatureDisabledGuard } from '../src/modules/book/book-feature-disabled.guard';

const db = new PrismaClient();
@Module({
  controllers: [BookController, BookShelfController, ActivityBooksController],
  providers: [
    BookService,
    AuditService,
    { provide: PrismaService, useValue: db },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: ApiResponseInterceptor },
  ],
})
class BookApiTestModule {}

describe('M9-BE-01 book API', () => {
  const owner = randomUUID();
  let baseUrl = '';
  let close: () => Promise<void>;

  beforeAll(async () => {
    await db.$connect();
    await db.user.create({ data: { id: owner, openid: `book-api-${owner}` } });
    const module = await Test.createTestingModule({ imports: [BookApiTestModule] })
      .overrideGuard(BookFeatureDisabledGuard)
      .useValue({ canActivate: () => true })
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
    const bookIds = (
      await db.book.findMany({ where: { createdByUserId: owner }, select: { id: true } })
    ).map((book) => book.id);
    await db.auditLog.deleteMany({ where: { targetType: 'Book', targetId: { in: bookIds } } });
    await db.auditLog.deleteMany({ where: { actorId: owner } });
    await db.book.deleteMany({ where: { createdByUserId: owner } });
    await db.user.delete({ where: { id: owner } });
    await close();
    await db.$disconnect();
  });

  it('keeps the discovery API private until review and rejects arbitrary publication targets', async () => {
    const path = `${baseUrl}/api/v1/books`;
    const created = await fetch(path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-test-user': owner,
        'idempotency-key': `public-${randomUUID()}`,
      },
      body: JSON.stringify({ title: 'API公开书', contentText: 'never in discovery' }),
    });
    const book = ((await created.json()) as { data: { id: string } }).data;
    const query = () =>
      fetch(`${path}/discover/public?title=API公开书`, { headers: { 'x-test-user': owner } });
    expect(
      (
        (await (await query()).json()) as {
          data: { total: number; items: Array<Record<string, unknown>> };
        }
      ).data.total,
    ).toBe(0);
    const invalid = await fetch(`${path}/${book.id}/publication-request`, {
      method: 'POST',
      headers: { 'x-test-user': randomUUID() },
    });
    expect(invalid.status).toBe(404);
    const requested = await fetch(`${path}/${book.id}/publication-request`, {
      method: 'POST',
      headers: { 'x-test-user': owner },
    });
    expect(requested.status).toBe(200);
    expect(
      (
        (await (await query()).json()) as {
          data: { total: number; items: Array<Record<string, unknown>> };
        }
      ).data.total,
    ).toBe(0);
    const service = new BookService(
      db as unknown as PrismaService,
      new AuditService(db as unknown as PrismaService),
    );
    await service.reviewByUser(owner, book.id, { decision: 'APPROVE' });
    const published = (
      (await (await query()).json()) as {
        data: { total: number; items: Array<Record<string, unknown>> };
      }
    ).data;
    expect(published.total).toBe(1);
    expect(published.items[0]).not.toHaveProperty('contentText');
    const withdrawn = await fetch(`${path}/${book.id}/withdraw-publication`, {
      method: 'POST',
      headers: { 'x-test-user': owner },
    });
    expect(withdrawn.status).toBe(200);
    expect(
      (
        (await (await query()).json()) as {
          data: { total: number; items: Array<Record<string, unknown>> };
        }
      ).data.total,
    ).toBe(0);
  });

  it('validates auth, input, idempotency and object access', async () => {
    const path = `${baseUrl}/api/v1/books`;
    const unauth = await fetch(path);
    expect(unauth.status).toBe(403);
    const invalid = await fetch(path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-test-user': owner,
        'idempotency-key': 'book-api-123',
      },
      body: JSON.stringify({ title: '   ' }),
    });
    expect(invalid.status).toBe(400);
    const key = `book-${randomUUID()}`;
    const create = () =>
      fetch(path, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-test-user': owner,
          'idempotency-key': key,
        },
        body: JSON.stringify({ title: ' 书本 ' }),
      });
    const first = await create();
    const again = await create();
    expect(first.status).toBe(201);
    expect(again.status).toBe(201);
    const a = (await first.json()) as { data: { id: string } };
    const b = (await again.json()) as { data: { id: string } };
    expect(a.data.id).toBe(b.data.id);
    const list = await fetch(`${path}?pageSize=51`, { headers: { 'x-test-user': owner } });
    expect(list.status).toBe(400);
    const hidden = await fetch(`${path}/${a.data.id}/archive`, {
      method: 'POST',
      headers: { 'x-test-user': randomUUID() },
    });
    expect(hidden.status).toBe(404);
  });
});
