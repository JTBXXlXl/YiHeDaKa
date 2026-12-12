import { HttpStatus, Injectable, Module } from '@nestjs/common';
import { GroupMemberStatus, GroupRole, GroupStatus, Prisma } from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { AuditModule } from '../../infrastructure/audit/audit.module';
import { OutboxModule } from '../../infrastructure/outbox/outbox.module';
import { ContentSafetyModule } from '../content-safety/content-safety.module';
import { FileModule } from '../file/file.module';
import { GroupService } from './group.service';

const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '资源不存在', HttpStatus.NOT_FOUND);
const forbidden = () => new AppException(ErrorCode.FORBIDDEN, '无操作权限', HttpStatus.FORBIDDEN);

@Injectable()
export class GroupActivityAccessService {
  constructor(
    private readonly db: PrismaService,
    private readonly groups: GroupService,
  ) {}

  async restoreExpired(groupId: string, userId: string) {
    await this.groups.restoreExpired(groupId, userId);
  }

  async restoreExpiredForUser(userId: string) {
    const expired = await this.db.groupMember.findMany({
      where: {
        userId,
        status: GroupMemberStatus.DISABLED,
        disabledUntil: { lte: new Date() },
        group: { status: GroupStatus.ACTIVE },
      },
      select: { groupId: true },
    });
    for (const member of expired) await this.groups.restoreExpired(member.groupId, userId);
  }

  async assertCanCreate(tx: Prisma.TransactionClient, groupId: string, userId: string) {
    await tx.$queryRaw`SELECT id FROM groups WHERE id = ${groupId}::uuid FOR UPDATE`;
    const group = await tx.group.findUnique({ where: { id: groupId } });
    const member = await tx.groupMember.findUnique({
      where: { groupId_userId: { groupId, userId } },
    });
    if (
      !group ||
      group.status !== GroupStatus.ACTIVE ||
      member?.status !== GroupMemberStatus.ACTIVE
    )
      throw hidden();
    if (member.role !== GroupRole.OWNER && member.role !== GroupRole.ADMIN) throw forbidden();
  }

  async assertCanManage(tx: Prisma.TransactionClient, groupId: string, userId: string) {
    await tx.$queryRaw`SELECT id FROM groups WHERE id = ${groupId}::uuid FOR UPDATE`;
    const group = await tx.group.findUnique({ where: { id: groupId } });
    const member = await tx.groupMember.findUnique({
      where: { groupId_userId: { groupId, userId } },
    });
    if (
      !group ||
      group.status !== GroupStatus.ACTIVE ||
      member?.status !== GroupMemberStatus.ACTIVE
    )
      throw hidden();
  }

  async canRead(groupId: string, userId: string) {
    await this.groups.restoreExpired(groupId, userId);
    const group = await this.db.group.findUnique({ where: { id: groupId } });
    const member = await this.db.groupMember.findUnique({
      where: { groupId_userId: { groupId, userId } },
    });
    return group?.status === GroupStatus.ACTIVE && member?.status === GroupMemberStatus.ACTIVE;
  }
}

@Module({
  imports: [AuditModule, OutboxModule, FileModule, ContentSafetyModule],
  providers: [GroupService, GroupActivityAccessService],
  exports: [GroupService, GroupActivityAccessService],
})
export class GroupActivityAccessModule {}
