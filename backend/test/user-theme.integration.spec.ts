import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { ApiExceptionFilter } from '../src/common/http/api-exception.filter';
import { ApiResponseInterceptor } from '../src/common/http/api-response.interceptor';
import { createValidationPipe } from '../src/common/http/validation.pipe';
import { API_GLOBAL_PREFIX } from '../src/common/http/api-paths';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { AuthController } from '../src/modules/auth/auth.controller';
import { AuthService } from '../src/modules/auth/auth.service';
import { AccessGuard } from '../src/modules/auth/access.guard';
import { RedisThrottlerStorage } from '../src/common/http/redis-throttler.storage';
import { WechatIdentityService } from '../src/modules/auth/wechat-identity.service';
import { UserThemeController } from '../src/modules/user/user-theme.controller';
import { UserThemeService } from '../src/modules/user/user-theme.service';
import { USER_THEME_IDS } from '../src/modules/user/user-theme.dto';

const url = new URL(process.env.DATABASE_URL || 'http://invalid');
if (
  process.env.EASYHE_P0_ISOLATED !== '1' ||
  url.hostname !== '127.0.0.1' ||
  (url.pathname !== '/easyhe_qa' && !/^\/easyhe_theme_[a-f0-9]{12}$/.test(url.pathname))
)
  throw new Error('Requires explicit isolated loopback theme test database');
const prisma = new PrismaClient();
const prefix = `theme_${randomUUID()}`;
const identity = { openid: `${prefix}_A` };
const audit = new AuditService(prisma as PrismaService);

@Module({
  controllers: [AuthController, UserThemeController],
  providers: [
    AuthService,
    OutboxService,
    AccessGuard,
    UserThemeService,
    { provide: AuditService, useValue: audit },
    { provide: PrismaService, useValue: prisma },
    {
      provide: ConfigService,
      useValue: { get: () => 'theme-test-pepper-very-long-isolated-123456' },
    },
    {
      provide: WechatIdentityService,
      useValue: { exchange: () => Promise.resolve({ ...identity }) },
    },
    { provide: RedisThrottlerStorage, useValue: { isBlocked: () => false, increment: () => ({}) } },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: ApiResponseInterceptor },
  ],
})
class ThemeTestModule {}

describe('account theme persistence with real database and auth', () => {
  let app: Awaited<ReturnType<typeof NestFactory.create>>;
  let base: string;
  let token: string;
  let userId: string;
  const codes: string[] = [];
  async function call(path: string, method = 'GET', body?: unknown, access = token) {
    const response = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(access ? { authorization: `Bearer ${access}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return {
      status: response.status,
      body: (await response.json()) as {
        code: string;
        message?: string;
        data: {
          themeId: string;
          accessToken: string;
          refreshToken: string;
          user: { id: string; themeId: string };
        };
      },
    };
  }
  async function login() {
    const code = `${prefix}_${randomUUID()}`;
    codes.push(code);
    const result = await call('/auth/wechat-login', 'POST', { code });
    expect(result.status).toBe(200);
    token = result.body.data.accessToken;
    return result.body.data;
  }
  beforeAll(async () => {
    app = await NestFactory.create(ThemeTestModule, { logger: false });
    app.use((req: { requestId: string }, _res: unknown, next: () => void) => {
      req.requestId = 'theme-integration';
      next();
    });
    app.useGlobalPipes(createValidationPipe());
    app.setGlobalPrefix(API_GLOBAL_PREFIX);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
    userId = (await login()).user.id;
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    const users = await prisma.user.findMany({ where: { openid: { startsWith: prefix } } });
    const ids = users.map((x) => x.id);
    const sessions = await prisma.authSession.findMany({ where: { userId: { in: ids } } });
    await prisma.outboxEvent.deleteMany({
      where: { aggregateId: { in: [...ids, ...sessions.map((x) => x.id)] } },
    });
    await prisma.auditLog.deleteMany({ where: { actorId: { in: ids } } });
    await prisma.authSession.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    // Login codes are hashes; remove only this test's hashes.
    const { createHmac } = await import('node:crypto');
    await prisma.wechatLoginCode.deleteMany({
      where: {
        codeHash: {
          in: codes.map((code) =>
            createHmac('sha256', 'theme-test-pepper-very-long-isolated-123456')
              .update(code)
              .digest('hex'),
          ),
        },
      },
    });
    await app?.close();
    await prisma.$disconnect();
  });

  it('defaults new accounts to the current front-end default', async () => {
    expect((await call('/me/theme')).body.data.themeId).toBe('lavender');
    expect((await call('/auth/me')).body.data.themeId).toBe('lavender');
  });
  it('persists every supported palette without changing profile data', async () => {
    await prisma.user.update({ where: { id: userId }, data: { nickname: 'keep-me' } });
    for (const themeId of USER_THEME_IDS) {
      const result = await call('/me/theme', 'PUT', { themeId });
      expect(result.status).toBe(200);
      expect(result.body.code).toBe('OK');
      expect(result.body.data.themeId).toBe(themeId);
      expect(await prisma.user.findUnique({ where: { id: userId } })).toMatchObject({
        themeId,
        nickname: 'keep-me',
      });
    }
  });
  it.each([
    {},
    { themeId: null },
    { themeId: '' },
    { themeId: 'MINT' },
    { themeId: '#fff' },
    { themeId: 1 },
    { themeId: {} },
    { themeId: 'x'.repeat(1000) },
    { themeId: 'mint', userId: randomUUID() },
  ])('rejects invalid or injected input %j', async (body) => {
    const result = await call('/me/theme', 'PUT', body);
    expect(result.status).toBe(400);
    expect(result.body.code).toBe('VALIDATION_FAILED');
    expect(result.body.message).toBe('请求参数校验失败');
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).themeId).toBe('lilac');
  });
  it('rejects missing authentication', async () => {
    expect((await call('/me/theme', 'GET', undefined, '')).status).toBe(401);
    expect((await call('/me/theme', 'PUT', { themeId: 'mint' }, '')).status).toBe(401);
  });
  it('keeps other accounts independent and restores theme on login and refresh', async () => {
    const aToken = token;
    identity.openid = `${prefix}_B`;
    expect((await login()).user.themeId).toBe('lavender');
    await call('/me/theme', 'PUT', { themeId: 'sky' });
    expect((await call('/me/theme', 'GET', undefined, aToken)).body.data.themeId).toBe('lilac');
    identity.openid = `${prefix}_A`;
    const logged = await login();
    expect(logged.user.themeId).toBe('lilac');
    const refreshed = await call('/auth/refresh', 'POST', { refreshToken: logged.refreshToken });
    expect(refreshed.body.data.user.themeId).toBe('lilac');
    token = refreshed.body.data.accessToken;
  });
  it('is idempotent for repeated values and rolls back on audit failure', async () => {
    const count = await prisma.auditLog.count({
      where: { actorId: userId, action: 'USER_THEME_UPDATED' },
    });
    await call('/me/theme', 'PUT', { themeId: 'lilac' });
    expect(
      await prisma.auditLog.count({ where: { actorId: userId, action: 'USER_THEME_UPDATED' } }),
    ).toBe(count);
    jest.spyOn(audit, 'write').mockRejectedValueOnce(new Error('controlled audit failure'));
    expect((await call('/me/theme', 'PUT', { themeId: 'mint' })).status).toBe(500);
    expect((await call('/me/theme')).body.data.themeId).toBe('lilac');
  });
  it('serializes concurrent saves and enforces the database allowlist', async () => {
    const results = await Promise.all(
      ['mint', 'rose'].map((themeId) => call('/me/theme', 'PUT', { themeId })),
    );
    expect(results.map((x) => x.status)).toEqual([200, 200]);
    expect(['mint', 'rose']).toContain((await call('/me/theme')).body.data.themeId);
    await expect(
      prisma.$executeRaw`UPDATE users SET theme_id='invalid' WHERE id=${userId}::uuid`,
    ).rejects.toThrow();
  });
  it('denies saves when an account is disabled', async () => {
    await prisma.user.update({ where: { id: userId }, data: { status: 'DISABLED' } });
    const result = await call('/me/theme', 'PUT', { themeId: 'mint' });
    expect(result.status).toBe(403);
    expect(result.body.code).toBe('ACCOUNT_DISABLED');
  });
});
