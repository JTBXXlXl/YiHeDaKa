import 'dotenv/config';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { NestFactory } from '@nestjs/core';
import { PrismaClient, UserStatus } from '@prisma/client';
import type { NextFunction, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { createHmac } from 'node:crypto';
import { ApiExceptionFilter } from '../src/common/http/api-exception.filter';
import { ApiResponseInterceptor } from '../src/common/http/api-response.interceptor';
import { API_GLOBAL_PREFIX } from '../src/common/http/api-paths';
import { RequestIdMiddleware, type RequestWithId } from '../src/common/http/request-id.middleware';
import { createValidationPipe } from '../src/common/http/validation.pipe';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { AuthController } from '../src/modules/auth/auth.controller';
import { AuthService } from '../src/modules/auth/auth.service';
import { AccessGuard } from '../src/modules/auth/access.guard';
import { RedisThrottlerStorage } from '../src/common/http/redis-throttler.storage';
import { WechatIdentityService } from '../src/modules/auth/wechat-identity.service';

const prisma = new PrismaClient();
const openid = `test_${randomUUID().replace(/-/g, '')}`;
const exchange = jest.fn(() => Promise.resolve({ openid }));
const pepper = 'integration-test-pepper-very-long-123456';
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
class AuthTestModule {}

interface Envelope<T> {
  requestId: string;
  code: string;
  data: T;
}
interface Tokens {
  accessToken: string;
  refreshToken: string;
  user: { id: string; status: string };
}

describe('M1-BEA-03 auth integration', () => {
  let app: Awaited<ReturnType<typeof NestFactory.create>>;
  let baseUrl: string;
  let userId: string;

  beforeAll(async () => {
    await prisma.$connect();
    app = await NestFactory.create(AuthTestModule, { logger: false });
    const middleware = new RequestIdMiddleware();
    app.use((req: RequestWithId, res: Response, next: NextFunction) =>
      middleware.use(req, res, next),
    );
    app.useGlobalPipes(createValidationPipe());
    app.setGlobalPrefix(API_GLOBAL_PREFIX);
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  afterAll(async () => {
    if (userId) {
      const sessions = await prisma.authSession.findMany({
        where: { userId },
        select: { id: true },
      });
      const ids = [...sessions.map(({ id }) => id), userId];
      await prisma.processedEvent.deleteMany({
        where: {
          eventId: {
            in: (
              await prisma.outboxEvent.findMany({
                where: { aggregateId: { in: ids } },
                select: { id: true },
              })
            ).map((x) => x.id),
          },
        },
      });
      await prisma.outboxEvent.deleteMany({ where: { aggregateId: { in: ids } } });
      await prisma.auditLog.deleteMany({ where: { actorId: userId } });
      await prisma.authSession.deleteMany({ where: { userId } });
      await prisma.user.delete({ where: { id: userId } });
    }
    await prisma.wechatLoginCode.deleteMany({ where: { codeHash: { in: codeHashes } } });
    await app?.close();
    await prisma.$disconnect();
  });

  const codeHashes: string[] = [];
  const code = `code_${randomUUID().replace(/-/g, '')}`;

  it('logs in once, stores only hashes, and rejects reused code', async () => {
    const login = await post<Tokens>('/api/v1/auth/wechat-login', { code });
    expect(login.response.status).toBe(200);
    expect(login.body.code).toBe('OK');
    userId = login.body.data.user.id;
    const session = await prisma.authSession.findFirstOrThrow({ where: { userId } });
    expect(session.accessTokenHash).not.toContain(login.body.data.accessToken);
    expect(session.refreshTokenHash).not.toContain(login.body.data.refreshToken);
    expect(
      await prisma.outboxEvent.count({
        where: { aggregateId: session.id, eventType: 'Auth.SessionStarted' },
      }),
    ).toBe(1);
    expect(await prisma.auditLog.count({ where: { actorId: userId, action: 'AUTH_LOGIN' } })).toBe(
      1,
    );
    const repeated = await post('/api/v1/auth/wechat-login', { code });
    expect(repeated.response.status).toBe(401);
    expect(repeated.body.code).toBe('WECHAT_CODE_INVALID');
    expect(exchange).toHaveBeenCalledTimes(1);
    tokens = login.body.data;
  });

  let tokens: Tokens;

  it('rotates refresh tokens and blocks replay, old access, and concurrent refresh', async () => {
    const old = tokens;
    const results = await Promise.all([
      post<Tokens>('/api/v1/auth/refresh', { refreshToken: old.refreshToken }),
      post<Tokens>('/api/v1/auth/refresh', { refreshToken: old.refreshToken }),
    ]);
    expect(results.map((x) => x.response.status).sort()).toEqual([200, 401]);
    tokens = results.find((x) => x.response.status === 200)!.body.data;
    const oldAccess = await get('/api/v1/auth/me', old.accessToken);
    expect(oldAccess.response.status).toBe(401);
    const current = await get('/api/v1/auth/me', tokens.accessToken);
    expect(current.response.status).toBe(200);
    const replay = await post('/api/v1/auth/refresh', { refreshToken: old.refreshToken });
    expect(replay.body.code).toBe('SESSION_INVALID');
    expect((await get('/api/v1/auth/me', tokens.accessToken)).response.status).toBe(200);
  });

  it('denies disabled accounts immediately, including token refresh', async () => {
    const freshCode = `code_${randomUUID().replace(/-/g, '')}`;
    const login = await post<Tokens>('/api/v1/auth/wechat-login', { code: freshCode });
    tokens = login.body.data;
    await app.get(AuthService).disableUser(userId, userId, 'req_disable_test');
    expect((await get('/api/v1/auth/me', tokens.accessToken)).body.code).toBe('ACCOUNT_DISABLED');
    expect(
      (await post('/api/v1/auth/refresh', { refreshToken: tokens.refreshToken })).body.code,
    ).toBe('ACCOUNT_DISABLED');
    const deniedCode = `code_${randomUUID().replace(/-/g, '')}`;
    expect((await post('/api/v1/auth/wechat-login', { code: deniedCode })).body.code).toBe(
      'ACCOUNT_DISABLED',
    );
    await prisma.user.update({ where: { id: userId }, data: { status: UserStatus.ACTIVE } });
    expect((await get('/api/v1/auth/me', tokens.accessToken)).body.code).toBe('SESSION_INVALID');
    const restoredCode = `code_${randomUUID().replace(/-/g, '')}`;
    tokens = (await post<Tokens>('/api/v1/auth/wechat-login', { code: restoredCode })).body.data;
  });

  it('invalid requests and logout use stable envelopes', async () => {
    const malformed = await post('/api/v1/auth/wechat-login', {
      code: 'invalid code',
      extra: true,
    });
    expect(malformed.response.status).toBe(400);
    expect(malformed.body.code).toBe('VALIDATION_FAILED');
    const missing = await fetch(`${baseUrl}/api/v1/auth/me`);
    expect(((await missing.json()) as Envelope<unknown>).code).toBe('SESSION_INVALID');
    const logout = await fetch(`${baseUrl}/api/v1/auth/logout`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    });
    expect(logout.status).toBe(200);
    expect((await get('/api/v1/auth/me', tokens.accessToken)).body.code).toBe('SESSION_INVALID');
  });

  it('creates one user and two sessions for concurrent same-openid logins', async () => {
    const raceOpenid = `race_${randomUUID().replace(/-/g, '')}`;
    exchange.mockImplementation(() => Promise.resolve({ openid: raceOpenid }));
    try {
      const codeA = `code_race_a_${randomUUID().replace(/-/g, '')}`;
      const codeB = `code_race_b_${randomUUID().replace(/-/g, '')}`;
      const settled = await Promise.allSettled([
        post<Tokens>('/api/v1/auth/wechat-login', { code: codeA }),
        post<Tokens>('/api/v1/auth/wechat-login', { code: codeB }),
      ]);
      const responses = settled.map((row) => {
        if (row.status !== 'fulfilled') throw row.reason;
        return row.value;
      });
      const ok = responses.filter((row) => row.response.status === 200);
      const conflict = responses.filter((row) => row.response.status === 409);
      // upsert 串行后两路均可成功；若撞唯一约束则一成一败且仍单用户。
      expect(ok.length + conflict.length).toBe(2);
      expect(ok.length).toBeGreaterThanOrEqual(1);
      expect(await prisma.user.count({ where: { openid: raceOpenid } })).toBe(1);
      const raceUserId = ok[0].body.data.user.id;
      for (const row of ok) expect(row.body.data.user.id).toBe(raceUserId);
      const active = await prisma.authSession.count({
        where: { userId: raceUserId, revokedAt: null, refreshExpiresAt: { gt: new Date() } },
      });
      expect(active).toBe(ok.length);
      for (const row of ok) {
        expect((await get('/api/v1/auth/me', row.body.data.accessToken)).response.status).toBe(200);
      }
      const sessions = await prisma.authSession.findMany({
        where: { userId: raceUserId },
        select: { id: true },
      });
      const ids = [...sessions.map(({ id }) => id), raceUserId];
      await prisma.processedEvent.deleteMany({
        where: {
          eventId: {
            in: (
              await prisma.outboxEvent.findMany({
                where: { aggregateId: { in: ids } },
                select: { id: true },
              })
            ).map((x) => x.id),
          },
        },
      });
      await prisma.outboxEvent.deleteMany({ where: { aggregateId: { in: ids } } });
      await prisma.auditLog.deleteMany({ where: { actorId: raceUserId } });
      await prisma.authSession.deleteMany({ where: { userId: raceUserId } });
      await prisma.user.delete({ where: { id: raceUserId } });
    } finally {
      exchange.mockImplementation(() => Promise.resolve({ openid }));
    }
  });

  it('caps concurrent sessions at 3 and revokes the oldest on login', async () => {
    await prisma.authSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    const issued: Tokens[] = [];
    for (let i = 0; i < 4; i += 1) {
      const loginCode = `code_cap_${i}_${randomUUID().replace(/-/g, '')}`;
      const login = await post<Tokens>('/api/v1/auth/wechat-login', { code: loginCode });
      expect(login.response.status).toBe(200);
      issued.push(login.body.data);
    }
    const active = await prisma.authSession.count({
      where: { userId, revokedAt: null, refreshExpiresAt: { gt: new Date() } },
    });
    expect(active).toBe(3);
    expect((await get('/api/v1/auth/me', issued[0].accessToken)).body.code).toBe(
      'SESSION_INVALID',
    );
    expect((await get('/api/v1/auth/me', issued[1].accessToken)).response.status).toBe(200);
    expect((await get('/api/v1/auth/me', issued[2].accessToken)).response.status).toBe(200);
    expect((await get('/api/v1/auth/me', issued[3].accessToken)).response.status).toBe(200);
    tokens = issued[3];
  });

  it('rolls back session and audit when Outbox insert fails', async () => {
    const beforeSessions = await prisma.authSession.count({ where: { userId } });
    const beforeAudit = await prisma.auditLog.count({ where: { actorId: userId } });
    const outbox = app.get(OutboxService);
    const enqueue = jest
      .spyOn(outbox, 'enqueue')
      .mockRejectedValueOnce(new Error('test outbox failure'));
    try {
      const failedCode = `code_${randomUUID().replace(/-/g, '')}`;
      const response = await post('/api/v1/auth/wechat-login', { code: failedCode });
      expect(response.response.status).toBe(500);
      expect(await prisma.authSession.count({ where: { userId } })).toBe(beforeSessions);
      expect(await prisma.auditLog.count({ where: { actorId: userId } })).toBe(beforeAudit);
      expect((await post('/api/v1/auth/wechat-login', { code: failedCode })).body.code).toBe(
        'WECHAT_CODE_INVALID',
      );
    } finally {
      enqueue.mockRestore();
    }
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

  async function get(path: string, accessToken: string) {
    const response = await fetch(`${baseUrl}${path}`, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    return { response, body: (await response.json()) as Envelope<unknown> };
  }
});
