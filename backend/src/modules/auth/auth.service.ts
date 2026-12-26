import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, UserStatus } from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { EnvironmentVariables } from '../../config/environment';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';
import type { AuthTokensDto, AuthUserDto } from './auth.dto';
import { WechatIdentityService } from './wechat-identity.service';

const ACCESS_LIFETIME_MS = 15 * 60_000;
const REFRESH_LIFETIME_MS = 30 * 24 * 60 * 60_000;
/** Max concurrent non-revoked sessions per user; excess oldest are revoked on login. */
const MAX_ACTIVE_SESSIONS = 3;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
    private readonly wechat: WechatIdentityService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  async login(code: string, requestId: string): Promise<AuthTokensDto> {
    const codeHash = this.hash(code);
    try {
      await this.prisma.wechatLoginCode.create({ data: { codeHash } });
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        throw new AppException(
          ErrorCode.WECHAT_CODE_INVALID,
          '微信登录凭证无效',
          HttpStatus.UNAUTHORIZED,
        );
      }
      throw error;
    }
    // 占位记录不回滚：即使微信或数据库短暂失败，同一 code 也不会被本服务重复使用。
    const identity = await this.wechat.exchange(code);
    const now = new Date();
    try {
      return await this.prisma.$transaction(async (tx) => {
        let user = await tx.user.upsert({
          where: { openid: identity.openid },
          create: { openid: identity.openid, unionid: identity.unionid },
          update: {},
        });
        this.assertActive(user.status);
        if (identity.unionid && user.unionid && user.unionid !== identity.unionid) {
          throw new AppException(ErrorCode.CONFLICT, '微信账号关联冲突', HttpStatus.CONFLICT);
        }
        if (identity.unionid && !user.unionid) {
          user = await tx.user.update({
            where: { id: user.id },
            data: { unionid: identity.unionid },
          });
        }
        const issued = this.issue(user.id, now);
        await tx.authSession.create({ data: issued.session });
        await this.enforceSessionCap(tx, user.id, issued.session.id, now);
        await this.audit.write(
          {
            actorId: user.id,
            action: 'AUTH_LOGIN',
            targetType: 'User',
            targetId: user.id,
            requestId,
          },
          tx,
        );
        await this.outbox.enqueue(
          {
            aggregateType: 'AuthSession',
            aggregateId: issued.session.id,
            eventType: 'Auth.SessionStarted',
            version: 1,
            payload: { userId: user.id, sessionId: issued.session.id },
            requestId,
          },
          tx,
        );
        return { ...issued.tokens, user: this.toAuthUser(user) };
      });
    } catch (error) {
      if (this.isUniqueViolation(error))
        throw new AppException(ErrorCode.CONFLICT, '微信账号关联冲突', HttpStatus.CONFLICT);
      throw error;
    }
  }

  async refresh(refreshToken: string, requestId: string): Promise<AuthTokensDto> {
    const parsed = this.parseToken(refreshToken);
    if (!parsed) throw this.invalidSession();
    const session = await this.prisma.authSession.findUnique({
      where: { id: parsed.id },
      include: { user: true },
    });
    if (!session || !this.hashEquals(session.refreshTokenHash, this.hash(refreshToken))) {
      throw this.invalidSession();
    }
    this.assertActive(session.user.status);
    if (session.revokedAt || session.refreshExpiresAt <= new Date()) throw this.invalidSession();
    const now = new Date();
    const issued = this.issue(session.userId, now, session.id);
    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.authSession.updateMany({
        where: {
          id: session.id,
          refreshTokenHash: session.refreshTokenHash,
          revokedAt: null,
          refreshExpiresAt: { gt: now },
        },
        data: {
          accessTokenHash: issued.session.accessTokenHash,
          refreshTokenHash: issued.session.refreshTokenHash,
          accessExpiresAt: issued.session.accessExpiresAt,
          refreshExpiresAt: issued.session.refreshExpiresAt,
        },
      });
      if (result.count !== 1) return false;
      await this.audit.write(
        {
          actorId: session.userId,
          action: 'AUTH_REFRESH',
          targetType: 'AuthSession',
          targetId: session.id,
          requestId,
        },
        tx,
      );
      await this.outbox.enqueue(
        {
          aggregateType: 'AuthSession',
          aggregateId: session.id,
          eventType: 'Auth.SessionRotated',
          version: 1,
          payload: { userId: session.userId, sessionId: session.id },
          requestId,
        },
        tx,
      );
      return true;
    });
    if (!updated) throw this.invalidSession();
    return { ...issued.tokens, user: this.toAuthUser(session.user) };
  }

  async logout(accessToken: string, requestId: string): Promise<void> {
    const session = await this.authenticatedSession(accessToken);
    await this.prisma.$transaction(async (tx) => {
      await tx.authSession.updateMany({
        where: { id: session.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit.write(
        {
          actorId: session.userId,
          action: 'AUTH_LOGOUT',
          targetType: 'AuthSession',
          targetId: session.id,
          requestId,
        },
        tx,
      );
      await this.outbox.enqueue(
        {
          aggregateType: 'AuthSession',
          aggregateId: session.id,
          eventType: 'Auth.SessionRevoked',
          version: 1,
          payload: { userId: session.userId, sessionId: session.id },
          requestId,
        },
        tx,
      );
    });
  }

  async currentUser(accessToken: string): Promise<AuthUserDto> {
    const session = await this.authenticatedSession(accessToken);
    return this.toAuthUser(session.user);
  }

  private toAuthUser(user: {
    themeId?: string;
    id: string;
    status: string;
    nickname?: string | null;
    avatarUrl?: string | null;
    bio?: string | null;
  }): AuthUserDto {
    return {
      id: user.id,
      status: user.status,
      nickname: user.nickname ?? null,
      avatarUrl: user.avatarUrl ?? null,
      bio: user.bio ?? null,
      themeId: user.themeId ?? 'lavender',
    };
  }

  // 供后续受权限保护的后台账号管理调用；本卡不开放禁用接口。
  async disableUser(userId: string, actorId: string, requestId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { status: UserStatus.DISABLED } });
      await tx.authSession.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit.write(
        {
          actorId,
          action: 'AUTH_ACCOUNT_DISABLED',
          targetType: 'User',
          targetId: userId,
          requestId,
        },
        tx,
      );
      await this.outbox.enqueue(
        {
          aggregateType: 'User',
          aggregateId: userId,
          eventType: 'Auth.AccountDisabled',
          version: 1,
          payload: { userId },
          requestId,
        },
        tx,
      );
    });
  }

  private async authenticatedSession(accessToken: string) {
    const parsed = this.parseToken(accessToken);
    if (!parsed) throw this.invalidSession();
    const session = await this.prisma.authSession.findUnique({
      where: { id: parsed.id },
      include: { user: true },
    });
    if (!session || !this.hashEquals(session.accessTokenHash, this.hash(accessToken)))
      throw this.invalidSession();
    this.assertActive(session.user.status);
    if (session.revokedAt || session.accessExpiresAt <= new Date()) throw this.invalidSession();
    return session;
  }

  /** Keep at most MAX_ACTIVE_SESSIONS; revoke oldest active rows excluding the just-issued one. */
  private async enforceSessionCap(
    tx: Prisma.TransactionClient,
    userId: string,
    keepSessionId: string,
    now: Date,
  ): Promise<void> {
    const active = await tx.authSession.findMany({
      where: {
        userId,
        revokedAt: null,
        refreshExpiresAt: { gt: now },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    if (active.length <= MAX_ACTIVE_SESSIONS) return;
    const keep = new Set<string>([keepSessionId]);
    for (let i = active.length - 1; i >= 0 && keep.size < MAX_ACTIVE_SESSIONS; i -= 1) {
      keep.add(active[i].id);
    }
    const revokeIds = active.map((row) => row.id).filter((id) => !keep.has(id));
    if (!revokeIds.length) return;
    await tx.authSession.updateMany({
      where: { id: { in: revokeIds } },
      data: { revokedAt: now },
    });
  }

  private issue(userId: string, now: Date, sessionId: string = randomUUID()) {
    const accessToken = `${sessionId}.${randomBytes(32).toString('base64url')}`;
    const refreshToken = `${sessionId}.${randomBytes(32).toString('base64url')}`;
    const accessExpiresAt = new Date(now.getTime() + ACCESS_LIFETIME_MS);
    const refreshExpiresAt = new Date(now.getTime() + REFRESH_LIFETIME_MS);
    return {
      session: {
        id: sessionId,
        userId,
        accessTokenHash: this.hash(accessToken),
        refreshTokenHash: this.hash(refreshToken),
        accessExpiresAt,
        refreshExpiresAt,
      },
      tokens: {
        accessToken,
        refreshToken,
        accessExpiresAt: accessExpiresAt.toISOString(),
        refreshExpiresAt: refreshExpiresAt.toISOString(),
      },
    };
  }

  private hash(value: string): string {
    const pepper = this.config.get('AUTH_TOKEN_PEPPER', { infer: true });
    if (!pepper)
      throw new AppException(
        ErrorCode.SERVICE_UNAVAILABLE,
        '登录服务尚未配置',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    return createHmac('sha256', pepper).update(value).digest('hex');
  }

  private hashEquals(left: string, right: string): boolean {
    return timingSafeEqual(Buffer.from(left), Buffer.from(right));
  }

  private parseToken(token: string): { id: string } | null {
    const match =
      /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/.exec(
        token,
      );
    return match ? { id: match[1] } : null;
  }

  private assertActive(status: UserStatus): void {
    if (status !== UserStatus.ACTIVE)
      throw new AppException(ErrorCode.ACCOUNT_DISABLED, '账号不可用', HttpStatus.FORBIDDEN);
  }

  private invalidSession(): AppException {
    return new AppException(ErrorCode.SESSION_INVALID, '登录会话无效', HttpStatus.UNAUTHORIZED);
  }

  private isUniqueViolation(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
  }
}
