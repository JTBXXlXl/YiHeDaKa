import 'dotenv/config';
import { createHmac, randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import type { NextFunction, Response } from 'express';
import { ApiExceptionFilter } from '../src/common/http/api-exception.filter';
import { ApiResponseInterceptor } from '../src/common/http/api-response.interceptor';
import { API_GLOBAL_PREFIX } from '../src/common/http/api-paths';
import { RedisThrottlerStorage } from '../src/common/http/redis-throttler.storage';
import { RequestIdMiddleware, type RequestWithId } from '../src/common/http/request-id.middleware';
import { createValidationPipe } from '../src/common/http/validation.pipe';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { AccessGuard } from '../src/modules/auth/access.guard';
import { AuthController } from '../src/modules/auth/auth.controller';
import { AuthService } from '../src/modules/auth/auth.service';
import { WechatIdentityService } from '../src/modules/auth/wechat-identity.service';

const prisma = new PrismaClient();
const openid = `auth_api_${randomUUID().replace(/-/g, '')}`;
const exchange = jest.fn(() => Promise.resolve({ openid }));
const pepper = 'auth-api-e2e-pepper-very-long-1234567890';
const config = { get: (key: string) => (key === 'AUTH_TOKEN_PEPPER' ? pepper : '') };

@Module({
  controllers: [AuthController],
  providers: [
    AuthService,
    AuditService,
    OutboxService,
    AccessGuard,
    {
      provide: RedisThrottlerStorage,
      useValue: {
        isBlocked: jest.fn().mockResolvedValue(false),
        increment: jest.fn().mockResolvedValue({}),
      },
    },
    { provide: PrismaService, useValue: prisma },
    { provide: ConfigService, useValue: config },
    { provide: WechatIdentityService, useValue: { exchange } },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: ApiResponseInterceptor },
  ],
})
class AuthApiTestModule {}

interface Envelope<T> {
  requestId: string;
  code: string;
  message?: string;
  data: T;
}

interface Tokens {
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: string;
  refreshExpiresAt: string;
  user: { id: string; status: string };
}

describe('M1-BEA-03 auth API e2e envelopes', () => {
  let baseUrl = '';
  let close: () => Promise<void>;
  let userId = '';
  const codeHashes: string[] = [];

  beforeAll(async () => {
    await prisma.$connect();
    const app = await NestFactory.create(AuthApiTestModule, { logger: false });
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
    if (userId) {
      const sessions = await prisma.authSession.findMany({
        where: { userId },
        select: { id: true },
      });
      const ids = [...sessions.map(({ id }) => id), userId];
      const events = await prisma.outboxEvent.findMany({
        where: { aggregateId: { in: ids } },
        select: { id: true },
      });
      await prisma.processedEvent.deleteMany({
        where: { eventId: { in: events.map((e) => e.id) } },
      });
      await prisma.outboxEvent.deleteMany({ where: { id: { in: events.map((e) => e.id) } } });
      await prisma.auditLog.deleteMany({ where: { actorId: userId } });
      await prisma.authSession.deleteMany({ where: { userId } });
      await prisma.user.delete({ where: { id: userId } });
    }
    await prisma.wechatLoginCode.deleteMany({ where: { codeHash: { in: codeHashes } } });
    await close?.();
    await prisma.$disconnect();
  });

  it('login and refresh return AuthTokens envelopes matching the FE contract', async () => {
    const login = await post<Tokens>('/api/v1/auth/wechat-login', {
      code: `code_${randomUUID().replace(/-/g, '')}`,
    });
    expect(login.response.status).toBe(200);
    userId = login.body.data.user.id;
    current = login.body.data;
    expect(login.body.code).toBe('OK');
    expect(login.body.requestId).toEqual(expect.any(String));
    expect(login.body.data.accessToken).toMatch(/^[A-Za-z0-9._-]+$/);
    expect(login.body.data.refreshToken).toMatch(/^[A-Za-z0-9._-]+$/);
    expect(login.body.data.accessExpiresAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(login.body.data.refreshExpiresAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(login.body.data.user.id).toEqual(expect.any(String));
    expect(login.body.data.user.status).toBe('ACTIVE');
    expect(Date.parse(login.body.data.accessExpiresAt)).toBeGreaterThan(Date.now());
    expect(Date.parse(login.body.data.refreshExpiresAt)).toBeGreaterThan(
      Date.parse(login.body.data.accessExpiresAt),
    );

    const refreshed = await post<Tokens>('/api/v1/auth/refresh', {
      refreshToken: login.body.data.refreshToken,
    });
    expect(refreshed.response.status).toBe(200);
    expect(refreshed.body.code).toBe('OK');
    expect(refreshed.body.data.accessToken).not.toBe(login.body.data.accessToken);
    expect(refreshed.body.data.refreshToken).not.toBe(login.body.data.refreshToken);
    expect(refreshed.body.data.user.id).toBe(userId);
    expect((await me(refreshed.body.data.accessToken)).body).toMatchObject({
      code: 'OK',
      data: { id: userId, status: 'ACTIVE' },
    });
    current = refreshed.body.data;
  });

  let current!: Tokens;

  it('refreshes when only the access token has expired', async () => {
    const session = await prisma.authSession.findFirstOrThrow({
      where: { userId, revokedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    await prisma.authSession.update({
      where: { id: session.id },
      data: { accessExpiresAt: new Date(Date.now() - 60_000) },
    });
    expect((await me(current.accessToken)).body.code).toBe('SESSION_INVALID');

    const refreshed = await post<Tokens>('/api/v1/auth/refresh', {
      refreshToken: current.refreshToken,
    });
    expect(refreshed.response.status).toBe(200);
    expect(refreshed.body.code).toBe('OK');
    expect(refreshed.body.data.accessToken).not.toBe(current.accessToken);
    expect((await me(refreshed.body.data.accessToken)).response.status).toBe(200);
    current = refreshed.body.data;
  });

  it('logout returns user envelope and rejects old access and refresh', async () => {
    const before = current;
    const logout = await fetch(`${baseUrl}/api/v1/auth/logout`, {
      method: 'POST',
      headers: { authorization: `Bearer ${before.accessToken}` },
    });
    expect(logout.status).toBe(200);
    const logoutBody = (await logout.json()) as Envelope<{ id: string; status: string }>;
    expect(logoutBody).toMatchObject({
      code: 'OK',
      data: { id: userId, status: 'ACTIVE' },
    });
    expect(logoutBody.requestId).toEqual(expect.any(String));

    expect((await me(before.accessToken)).body.code).toBe('SESSION_INVALID');
    const staleRefresh = await post('/api/v1/auth/refresh', {
      refreshToken: before.refreshToken,
    });
    expect(staleRefresh.response.status).toBe(401);
    expect(staleRefresh.body.code).toBe('SESSION_INVALID');

    // Re-login so afterAll still has a clean user row and later cases can run if added.
    current = (
      await post<Tokens>('/api/v1/auth/wechat-login', {
        code: `code_${randomUUID().replace(/-/g, '')}`,
      })
    ).body.data;
  });

  it('maps missing auth, bad refresh, and invalid bodies to stable error envelopes', async () => {
    const missingMe = await fetch(`${baseUrl}/api/v1/auth/me`);
    expect(missingMe.status).toBe(401);
    const missingMeBody = (await missingMe.json()) as Envelope<null>;
    expect(missingMeBody.code).toBe('SESSION_INVALID');
    expect(missingMeBody.requestId).toEqual(expect.any(String));

    const missingLogout = await fetch(`${baseUrl}/api/v1/auth/logout`, { method: 'POST' });
    expect(missingLogout.status).toBe(401);
    expect(await missingLogout.json()).toMatchObject({ code: 'SESSION_INVALID' });

    const garbageRefresh = await post('/api/v1/auth/refresh', {
      refreshToken: 'x'.repeat(48),
    });
    expect(garbageRefresh.response.status).toBe(401);
    expect(garbageRefresh.body.code).toBe('SESSION_INVALID');

    const shortRefresh = await post('/api/v1/auth/refresh', { refreshToken: 'too-short' });
    expect(shortRefresh.response.status).toBe(400);
    expect(shortRefresh.body.code).toBe('VALIDATION_FAILED');

    const badLogin = await post('/api/v1/auth/wechat-login', { code: 'has space' });
    expect(badLogin.response.status).toBe(400);
    expect(badLogin.body.code).toBe('VALIDATION_FAILED');
  });

  async function post<T = unknown>(path: string, body: object) {
    if (path.endsWith('wechat-login') && 'code' in body && typeof body.code === 'string') {
      codeHashes.push(createHmac('sha256', pepper).update(body.code).digest('hex'));
    }
    const response = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { response, body: (await response.json()) as Envelope<T> };
  }

  async function me(accessToken: string) {
    const response = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    return { response, body: (await response.json()) as Envelope<unknown> };
  }
});
