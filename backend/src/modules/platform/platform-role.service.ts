import { HttpStatus, Injectable } from '@nestjs/common';
import { lockUserIdentities, requireActiveIdentity } from '../../common/db/lock-user-identities';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { PLATFORM_ROLES, type PlatformRole } from './platform-role.constants';

@Injectable()
export class PlatformRoleService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async listRoles(userId: string): Promise<PlatformRole[]> {
    const rows = await this.db.platformUserRole.findMany({
      where: { userId },
      select: { role: true },
      orderBy: { role: 'asc' },
    });
    return rows
      .map((row) => row.role)
      .filter((role): role is PlatformRole => (PLATFORM_ROLES as readonly string[]).includes(role));
  }

  async hasAny(userId: string, roles: PlatformRole[]): Promise<boolean> {
    if (roles.length === 0) return false;
    const hit = await this.db.platformUserRole.findFirst({
      where: { userId, role: { in: roles } },
      select: { role: true },
    });
    return Boolean(hit);
  }

  async requireAny(userId: string, roles: PlatformRole[], message = '无平台运营权限') {
    if (!(await this.hasAny(userId, roles)))
      throw new AppException(ErrorCode.FORBIDDEN, message, HttpStatus.FORBIDDEN);
  }

  async grant(actorId: string, userId: string, role: PlatformRole, requestId: string) {
    await this.requireAny(actorId, ['PLATFORM_SUPER'], '无角色授予权限');
    if (!(PLATFORM_ROLES as readonly string[]).includes(role))
      throw new AppException(ErrorCode.VALIDATION_FAILED, '角色无效', HttpStatus.BAD_REQUEST);
    await this.db.$transaction(async (tx) => {
      const users = await lockUserIdentities(tx, [actorId, userId]);
      requireActiveIdentity(users, actorId);
      if (
        !(await tx.platformUserRole.findUnique({
          where: { userId_role: { userId: actorId, role: 'PLATFORM_SUPER' } },
        }))
      )
        throw new AppException(ErrorCode.FORBIDDEN, '无角色授予权限', HttpStatus.FORBIDDEN);
      requireActiveIdentity(users, userId);
      await tx.platformUserRole.upsert({
        where: { userId_role: { userId, role } },
        create: { userId, role, grantedBy: actorId },
        update: {},
      });
      await this.audit.write(
        {
          actorId,
          action: 'PLATFORM_ROLE_GRANTED',
          targetType: 'User',
          targetId: userId,
          requestId,
          metadata: { role },
        },
        tx,
      );
    });
    return { userId, roles: await this.listRoles(userId) };
  }

  async revoke(actorId: string, userId: string, role: PlatformRole, requestId: string) {
    await this.requireAny(actorId, ['PLATFORM_SUPER'], '无角色回收权限');
    await this.db.$transaction(async (tx) => {
      const users = await lockUserIdentities(tx, [actorId, userId]);
      requireActiveIdentity(users, actorId);
      if (
        !(await tx.platformUserRole.findUnique({
          where: { userId_role: { userId: actorId, role: 'PLATFORM_SUPER' } },
        }))
      )
        throw new AppException(ErrorCode.FORBIDDEN, '无角色回收权限', HttpStatus.FORBIDDEN);

      const existing = await tx.platformUserRole.findUnique({
        where: { userId_role: { userId, role } },
      });
      if (!existing)
        throw new AppException(ErrorCode.RESOURCE_NOT_FOUND, '角色不存在', HttpStatus.NOT_FOUND);
      await tx.platformUserRole.delete({ where: { userId_role: { userId, role } } });
      await this.audit.write(
        {
          actorId,
          action: 'PLATFORM_ROLE_REVOKED',
          targetType: 'User',
          targetId: userId,
          requestId,
          metadata: { role },
        },
        tx,
      );
    });
    return { userId, roles: await this.listRoles(userId) };
  }
}
