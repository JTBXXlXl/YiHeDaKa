import { HttpStatus, Injectable } from '@nestjs/common';
import { GroupMemberStatus, GroupRole, GroupStatus, Prisma } from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';

export type MemberCapability = 'MANAGE_MEMBERS' | 'MANAGE_CATEGORIES';
const hidden = () => new AppException(ErrorCode.RESOURCE_NOT_FOUND, '资源不存在', HttpStatus.NOT_FOUND);
const forbidden = () => new AppException(ErrorCode.FORBIDDEN, '无操作权限', HttpStatus.FORBIDDEN);
const conflict = () => new AppException(ErrorCode.CONFLICT, '状态冲突', HttpStatus.CONFLICT);

@Injectable()
export class GroupMemberCapabilityService {
  constructor(private readonly db: PrismaService, private readonly audit: AuditService, private readonly outbox: OutboxService) {}

  async has(tx: Prisma.TransactionClient, memberId: string, capability: MemberCapability) {
    const rows = await tx.$queryRaw<{ member_id: string }[]>`SELECT member_id FROM group_member_capability_grants WHERE member_id = ${memberId}::uuid AND capability = ${capability}`;
    return rows.length > 0;
  }

  async set(actorId: string, groupId: string, userId: string, capability: MemberCapability, enabled: boolean, requestId: string) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM groups WHERE id = ${groupId}::uuid FOR UPDATE`;
      const group = await tx.group.findUnique({ where: { id: groupId } });
      const actor = await tx.groupMember.findUnique({ where: { groupId_userId: { groupId, userId: actorId } } });
      if (!group || group.status !== GroupStatus.ACTIVE || actor?.status !== GroupMemberStatus.ACTIVE) throw hidden();
      if (actor.role !== GroupRole.OWNER) throw forbidden();
      const target = await tx.groupMember.findUnique({ where: { groupId_userId: { groupId, userId } } });
      if (!target) throw hidden();
      if (target.status !== GroupMemberStatus.ACTIVE || target.role !== GroupRole.MEMBER) throw conflict();
      const exists = await this.has(tx, target.id, capability);
      if (exists !== enabled) {
        if (enabled) {
          await tx.$executeRaw`INSERT INTO group_member_capability_grants (member_id, capability, granted_by) VALUES (${target.id}::uuid, ${capability}, ${actorId}::uuid)`;
        } else {
          await tx.$executeRaw`DELETE FROM group_member_capability_grants WHERE member_id = ${target.id}::uuid AND capability = ${capability}`;
        }
        await this.audit.write({ actorId, action: enabled ? 'GROUP_CAPABILITY_GRANTED' : 'GROUP_CAPABILITY_REVOKED', targetType: 'GroupMember', targetId: target.id, requestId, metadata: { groupId, userId, capability } }, tx);
        await this.outbox.enqueue({ aggregateType: 'Group', aggregateId: groupId, eventType: enabled ? 'Group.MemberCapabilityGranted' : 'Group.MemberCapabilityRevoked', version: 1, requestId, payload: { actorId, userId, capability } }, tx);
      }
      return { groupId, userId, capability, enabled };
    });
  }

  async list(actorId: string, groupId: string, userId: string) {
    const group = await this.db.group.findUnique({ where: { id: groupId } });
    const actor = await this.db.groupMember.findUnique({ where: { groupId_userId: { groupId, userId: actorId } } });
    if (!group || group.status !== GroupStatus.ACTIVE || actor?.status !== GroupMemberStatus.ACTIVE) throw hidden();
    if (actor.role !== GroupRole.OWNER && actorId !== userId) throw forbidden();
    const target = await this.db.groupMember.findUnique({ where: { groupId_userId: { groupId, userId } } });
    if (!target || target.status !== GroupMemberStatus.ACTIVE) throw hidden();
    const rows = await this.db.$queryRaw<{ capability: MemberCapability }[]>`SELECT capability FROM group_member_capability_grants WHERE member_id = ${target.id}::uuid ORDER BY capability`;
    return { groupId, userId, capabilities: rows.map((row) => row.capability) };
  }
}
