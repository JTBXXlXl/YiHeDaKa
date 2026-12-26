import { HttpStatus, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  GroupManagementAction,
  GroupMemberStatus,
  GroupRole,
  GroupStatus,
  PlanStatus,
  Prisma,
} from '@prisma/client';
import { lockUserIdentities, requireActiveIdentity } from '../../common/db/lock-user-identities';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';
import { ActivityGroupLifecycleService } from '../activity/activity-group-lifecycle.service';
import { ContentSafetyService } from '../content-safety/content-safety.service';
import type { GroupPageDto } from './group.dto';
import { GroupService } from './group.service';

const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '资源不存在', HttpStatus.NOT_FOUND);
const forbidden = () => new AppException(ErrorCode.FORBIDDEN, '无操作权限', HttpStatus.FORBIDDEN);
const conflict = () => new AppException(ErrorCode.CONFLICT, '状态冲突', HttpStatus.CONFLICT);
const invalid = () =>
  new AppException(ErrorCode.VALIDATION_FAILED, '请求参数校验失败', HttpStatus.BAD_REQUEST);
const MAX_ADMINS = 10;

@Injectable()
export class GroupManagementService {
  constructor(
    private readonly db: PrismaService,
    private readonly groups: GroupService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly activityLifecycle: ActivityGroupLifecycleService,
    private readonly safety: ContentSafetyService,
  ) {}

  private async lock(tx: Prisma.TransactionClient, groupId: string) {
    await tx.$queryRaw`SELECT id FROM groups WHERE id = ${groupId}::uuid FOR UPDATE`;
  }

  private async actor(
    tx: Prisma.TransactionClient,
    groupId: string,
    actorId: string,
    allowDissolved = false,
  ) {
    const group = await tx.group.findUnique({ where: { id: groupId } });
    const actor = await tx.groupMember.findUnique({
      where: { groupId_userId: { groupId, userId: actorId } },
    });
    if (
      !group ||
      !actor ||
      actor.status !== GroupMemberStatus.ACTIVE ||
      (!allowDissolved && group.status !== GroupStatus.ACTIVE)
    )
      throw hidden();
    return { group, actor };
  }

  private async assertManager(
    tx: Prisma.TransactionClient,
    member: { id: string; role: GroupRole },
  ) {
    if (member.role === GroupRole.OWNER || member.role === GroupRole.ADMIN) return;
    const grants = await tx.$queryRaw<
      { member_id: string }[]
    >`SELECT member_id FROM group_member_capability_grants WHERE member_id = ${member.id}::uuid AND capability = 'MANAGE_MEMBERS'`;
    if (!grants.length) throw forbidden();
  }

  private async target(tx: Prisma.TransactionClient, groupId: string, userId: string) {
    const member = await tx.groupMember.findUnique({
      where: { groupId_userId: { groupId, userId } },
    });
    if (!member) throw hidden();
    return member;
  }

  private async clearMemberCategories(tx: Prisma.TransactionClient, memberId: string) {
    await tx.$executeRaw`DELETE FROM group_member_category_assignments WHERE member_id = ${memberId}::uuid`;
    await tx.$executeRaw`DELETE FROM group_member_capability_grants WHERE member_id = ${memberId}::uuid`;
  }

  private async record(
    tx: Prisma.TransactionClient,
    groupId: string,
    actorId: string,
    targetUserId: string | null,
    action: Exclude<GroupManagementAction, 'AUDIO_PREVIEW_GRANTED'>,
    requestId: string,
    beforeState: Prisma.InputJsonObject,
    afterState: Prisma.InputJsonObject,
    reason?: string,
  ) {
    await tx.groupManagementLog.create({
      data: {
        groupId,
        actorId,
        targetUserId,
        action,
        requestId,
        reason: reason || null,
        beforeState,
        afterState,
      },
    });
    await this.audit.write(
      {
        actorId,
        action: `GROUP_${action}`,
        targetType: 'Group',
        targetId: groupId,
        requestId,
        metadata: { targetUserId },
      },
      tx,
    );
    const eventTypes: Record<Exclude<GroupManagementAction, 'AUDIO_PREVIEW_GRANTED'>, string> = {
      MEMBER_REMOVED: 'Group.MemberRemoved',
      ADMIN_GRANTED: 'Group.AdminGranted',
      ADMIN_REVOKED: 'Group.AdminRevoked',
      MEMBER_DISABLED: 'Group.MemberDisabled',
      MEMBER_ENABLED: 'Group.MemberEnabled',
      MEMBER_AUTO_ENABLED: 'Group.MemberAutoEnabled',
      MEMBER_LEFT: 'Group.MemberLeft',
      OWNER_TRANSFERRED: 'Group.OwnerTransferred',
      GROUP_DISSOLVED: 'Group.Dissolved',
    };
    await this.outbox.enqueue(
      {
        aggregateType: 'Group',
        aggregateId: groupId,
        eventType: eventTypes[action],
        version: 1,
        requestId,
        payload: { actorId, ...(targetUserId ? { targetUserId } : {}), beforeState, afterState },
      },
      tx,
    );
  }

  private normalizeReason(reason: string | undefined, required = false) {
    const value = reason?.trim() || null;
    if ((required && !value) || (value && [...value].length > 500)) throw invalid();
    return value ?? undefined;
  }

  private result(
    groupId: string,
    userId: string,
    role: GroupRole,
    status: GroupMemberStatus,
    disabledUntil?: Date | null,
  ) {
    return {
      groupId,
      targetUserId: userId,
      role,
      memberStatus: status,
      disabledUntil: disabledUntil ?? null,
    };
  }

  async assertCanDisable(actorId: string, groupId: string, userId: string): Promise<void> {
    await this.db.$transaction(async (tx) => {
      const { actor } = await this.actor(tx, groupId, actorId);
      await this.assertManager(tx, actor);
      if (actorId === userId) throw forbidden();
      const member = await this.target(tx, groupId, userId);
      if (member.role !== GroupRole.MEMBER) throw forbidden();
      if (member.status !== GroupMemberStatus.ACTIVE) throw conflict();
    });
  }

  async assertCanManageMemberAction(
    actorId: string,
    groupId: string,
    userId: string,
    action: 'REMOVE' | 'ENABLE',
  ): Promise<void> {
    await this.db.$transaction(async (tx) => {
      const { actor } = await this.actor(tx, groupId, actorId);
      await this.assertManager(tx, actor);
      if (actorId === userId) throw forbidden();
      const member = await this.target(tx, groupId, userId);
      if (member.role !== GroupRole.MEMBER) throw forbidden();
      if (
        action === 'REMOVE' &&
        member.status !== GroupMemberStatus.ACTIVE &&
        member.status !== GroupMemberStatus.DISABLED
      )
        throw conflict();
      if (action === 'ENABLE' && member.status !== GroupMemberStatus.DISABLED) throw conflict();
    });
  }

  async remove(
    actorId: string,
    groupId: string,
    userId: string,
    requestId: string,
    reason?: string,
    retryDraft?: { id: string; updatedAt: Date; expiresAt: Date },
  ) {
    await this.groups.restoreExpired(groupId, actorId);
    const normalizedReason = this.normalizeReason(reason);
    const prior = await this.db.$transaction(async (tx) => {
      const { actor } = await this.actor(tx, groupId, actorId);
      await this.assertManager(tx, actor);
      if (actorId === userId) throw forbidden();
      const member = await this.target(tx, groupId, userId);
      if (member.role !== GroupRole.MEMBER) throw forbidden();
      if (member.status === GroupMemberStatus.REMOVED)
        return this.result(groupId, userId, member.role, member.status);
      if (member.status === GroupMemberStatus.LEFT) throw conflict();
      return null;
    });
    if (prior) {
      if (retryDraft) throw conflict();
      return prior;
    }
    if (normalizedReason) {
      try {
        await this.safety.assertTextAllowed(
          actorId,
          3,
          normalizedReason,
          retryDraft
            ? undefined
            : {
                kind: 'GROUP_MANAGEMENT',
                targetId: groupId,
                requestKey: createHash('sha256')
                  .update(`GROUP_REMOVE:${actorId}:${groupId}:${userId}:${requestId}`)
                  .digest('hex'),
                snapshot: {
                  action: 'REMOVE',
                  groupId,
                  targetUserId: userId,
                  reason: normalizedReason,
                },
                noticeKind: 'CONTENT_ACTION_NEEDS_EDIT',
              },
        );
      } catch (error) {
        if (!retryDraft || !(error instanceof AppException)) throw error;
        const response = error.getResponse() as { message?: string };
        const available = retryDraft.expiresAt > new Date();
        throw new AppException(error.code, response.message ?? '内容审核失败', error.getStatus(), {
          draftId: available ? retryDraft.id : null,
          draftSaved: available,
        });
      }
    }
    return this.db.$transaction(async (tx) => {
      await this.lock(tx, groupId);
      const { actor } = await this.actor(tx, groupId, actorId);
      await this.assertManager(tx, actor);
      if (actorId === userId) throw forbidden();
      const member = await this.target(tx, groupId, userId);
      if (member.role !== GroupRole.MEMBER) throw forbidden();
      if (member.status === GroupMemberStatus.REMOVED) {
        if (retryDraft) throw conflict();
        return this.result(groupId, userId, member.role, member.status);
      }
      if (member.status === GroupMemberStatus.LEFT) throw conflict();
      if (retryDraft) {
        const consumed = await tx.$executeRaw`
          DELETE FROM content_safety_drafts WHERE id=${retryDraft.id}::uuid
            AND user_id=${actorId}::uuid AND kind='GROUP_MANAGEMENT'
            AND target_id=${groupId}::uuid AND updated_at=${retryDraft.updatedAt}
            AND expires_at>CURRENT_TIMESTAMP`;
        if (consumed !== 1) throw conflict();
      }
      await tx.groupMember.update({
        where: { id: member.id },
        data: { status: GroupMemberStatus.REMOVED, leftAt: new Date(), disabledUntil: null },
      });
      await this.clearMemberCategories(tx, member.id);
      await this.record(
        tx,
        groupId,
        actorId,
        userId,
        GroupManagementAction.MEMBER_REMOVED,
        requestId,
        { role: member.role, status: member.status },
        { role: member.role, status: GroupMemberStatus.REMOVED },
        normalizedReason,
      );
      return this.result(groupId, userId, member.role, GroupMemberStatus.REMOVED);
    });
  }

  async setAdmin(
    actorId: string,
    groupId: string,
    userId: string,
    grant: boolean,
    requestId: string,
  ) {
    await this.groups.restoreExpired(groupId, actorId);
    return this.db.$transaction(async (tx) => {
      await this.lock(tx, groupId);
      const users = await lockUserIdentities(tx, [actorId, userId]);
      requireActiveIdentity(users, actorId);

      const { actor } = await this.actor(tx, groupId, actorId);
      if (actor.role !== GroupRole.OWNER) throw forbidden();
      const member = await this.target(tx, groupId, userId);
      if (member.role === GroupRole.OWNER) throw forbidden();
      if (member.status !== GroupMemberStatus.ACTIVE) throw conflict();
      if (grant) requireActiveIdentity(users, userId);
      const desired = grant ? GroupRole.ADMIN : GroupRole.MEMBER;
      if (member.role === desired) return this.result(groupId, userId, member.role, member.status);
      if (grant) {
        const adminCount = await tx.groupMember.count({
          where: { groupId, role: GroupRole.ADMIN, status: GroupMemberStatus.ACTIVE },
        });
        if (adminCount >= MAX_ADMINS) throw conflict();
      }
      await tx.groupMember.update({ where: { id: member.id }, data: { role: desired } });
      await tx.$executeRaw`DELETE FROM group_member_capability_grants WHERE member_id = ${member.id}::uuid`;
      await this.record(
        tx,
        groupId,
        actorId,
        userId,
        grant ? GroupManagementAction.ADMIN_GRANTED : GroupManagementAction.ADMIN_REVOKED,
        requestId,
        { role: member.role, status: member.status },
        { role: desired, status: member.status },
      );
      return this.result(groupId, userId, desired, member.status);
    });
  }

  async disable(
    actorId: string,
    groupId: string,
    userId: string,
    requestId: string,
    reason: string,
    until?: string,
    retryDraft?: { id: string; updatedAt: Date; expiresAt: Date },
  ) {
    await this.groups.restoreExpired(groupId, actorId);
    const normalizedReason = this.normalizeReason(reason, true)!;
    const disabledUntil = until ? new Date(until) : null;
    if (
      until &&
      (!Number.isFinite(disabledUntil!.getTime()) ||
        disabledUntil! <= new Date() ||
        disabledUntil!.getTime() > Date.now() + 365 * 86_400_000)
    )
      throw invalid();
    const prior = await this.db.$transaction(async (tx) => {
      const { actor } = await this.actor(tx, groupId, actorId);
      await this.assertManager(tx, actor);
      if (actorId === userId) throw forbidden();
      const member = await this.target(tx, groupId, userId);
      if (member.role !== GroupRole.MEMBER) throw forbidden();
      if (member.status === GroupMemberStatus.DISABLED) {
        const last = await tx.groupManagementLog.findFirst({
          where: { groupId, targetUserId: userId, action: GroupManagementAction.MEMBER_DISABLED },
          orderBy: { createdAt: 'desc' },
        });
        if (
          last?.reason !== normalizedReason ||
          member.disabledUntil?.getTime() !== disabledUntil?.getTime()
        )
          throw conflict();
        return this.result(groupId, userId, member.role, member.status, member.disabledUntil);
      }
      if (member.status !== GroupMemberStatus.ACTIVE) throw conflict();
      return null;
    });
    if (prior) {
      if (retryDraft) throw conflict();
      return prior;
    }
    try {
      await this.safety.assertTextAllowed(
        actorId,
        3,
        normalizedReason,
        retryDraft
          ? undefined
          : {
              kind: 'GROUP_MANAGEMENT',
              targetId: groupId,
              requestKey: createHash('sha256')
                .update(`GROUP_DISABLE:${actorId}:${groupId}:${userId}:${requestId}`)
                .digest('hex'),
              snapshot: {
                action: 'DISABLE',
                groupId,
                targetUserId: userId,
                reason: normalizedReason,
                until: until ?? null,
              },
              noticeKind: 'CONTENT_ACTION_NEEDS_EDIT',
            },
      );
    } catch (error) {
      if (!retryDraft || !(error instanceof AppException)) throw error;
      const response = error.getResponse() as { message?: string };
      const available = retryDraft.expiresAt > new Date();
      throw new AppException(error.code, response.message ?? '内容审核失败', error.getStatus(), {
        draftId: available ? retryDraft.id : null,
        draftSaved: available,
      });
    }
    return this.db.$transaction(async (tx) => {
      await this.lock(tx, groupId);
      const { actor } = await this.actor(tx, groupId, actorId);
      await this.assertManager(tx, actor);
      if (actorId === userId) throw forbidden();
      const member = await this.target(tx, groupId, userId);
      if (member.role !== GroupRole.MEMBER) throw forbidden();
      if (member.status === GroupMemberStatus.DISABLED) {
        if (retryDraft) throw conflict();
        const last = await tx.groupManagementLog.findFirst({
          where: { groupId, targetUserId: userId, action: GroupManagementAction.MEMBER_DISABLED },
          orderBy: { createdAt: 'desc' },
        });
        if (
          last?.reason !== normalizedReason ||
          member.disabledUntil?.getTime() !== disabledUntil?.getTime()
        )
          throw conflict();
        return this.result(groupId, userId, member.role, member.status, member.disabledUntil);
      }
      if (member.status !== GroupMemberStatus.ACTIVE) throw conflict();
      if (retryDraft) {
        const consumed = await tx.$executeRaw`
          DELETE FROM content_safety_drafts WHERE id=${retryDraft.id}::uuid
            AND user_id=${actorId}::uuid AND kind='GROUP_MANAGEMENT'
            AND target_id=${groupId}::uuid AND updated_at=${retryDraft.updatedAt}
            AND expires_at>CURRENT_TIMESTAMP`;
        if (consumed !== 1) throw conflict();
      }
      await tx.groupMember.update({
        where: { id: member.id },
        data: { status: GroupMemberStatus.DISABLED, disabledUntil },
      });
      await this.clearMemberCategories(tx, member.id);
      await this.record(
        tx,
        groupId,
        actorId,
        userId,
        GroupManagementAction.MEMBER_DISABLED,
        requestId,
        { role: member.role, status: member.status },
        { role: member.role, status: GroupMemberStatus.DISABLED },
        normalizedReason,
      );
      return this.result(groupId, userId, member.role, GroupMemberStatus.DISABLED, disabledUntil);
    });
  }

  async enable(
    actorId: string,
    groupId: string,
    userId: string,
    requestId: string,
    reason?: string,
    retryDraft?: { id: string; updatedAt: Date; expiresAt: Date },
  ) {
    await this.groups.restoreExpired(groupId, actorId);
    const normalizedReason = this.normalizeReason(reason);
    const prior = await this.db.$transaction(async (tx) => {
      const { actor } = await this.actor(tx, groupId, actorId);
      await this.assertManager(tx, actor);
      if (actorId === userId) throw forbidden();
      const member = await this.target(tx, groupId, userId);
      if (member.role !== GroupRole.MEMBER) throw forbidden();
      if (member.status === GroupMemberStatus.ACTIVE)
        return this.result(groupId, userId, member.role, member.status);
      if (member.status !== GroupMemberStatus.DISABLED) throw conflict();
      return null;
    });
    if (prior) {
      if (retryDraft) throw conflict();
      return prior;
    }
    if (normalizedReason) {
      try {
        await this.safety.assertTextAllowed(
          actorId,
          3,
          normalizedReason,
          retryDraft
            ? undefined
            : {
                kind: 'GROUP_MANAGEMENT',
                targetId: groupId,
                requestKey: createHash('sha256')
                  .update(`GROUP_ENABLE:${actorId}:${groupId}:${userId}:${requestId}`)
                  .digest('hex'),
                snapshot: {
                  action: 'ENABLE',
                  groupId,
                  targetUserId: userId,
                  reason: normalizedReason,
                },
                noticeKind: 'CONTENT_ACTION_NEEDS_EDIT',
              },
        );
      } catch (error) {
        if (!retryDraft || !(error instanceof AppException)) throw error;
        const response = error.getResponse() as { message?: string };
        const available = retryDraft.expiresAt > new Date();
        throw new AppException(error.code, response.message ?? '内容审核失败', error.getStatus(), {
          draftId: available ? retryDraft.id : null,
          draftSaved: available,
        });
      }
    }
    return this.db.$transaction(async (tx) => {
      await this.lock(tx, groupId);
      const { actor } = await this.actor(tx, groupId, actorId);
      await this.assertManager(tx, actor);
      if (actorId === userId) throw forbidden();
      const member = await this.target(tx, groupId, userId);
      if (member.role !== GroupRole.MEMBER) throw forbidden();
      if (member.status === GroupMemberStatus.ACTIVE) {
        if (retryDraft) throw conflict();
        return this.result(groupId, userId, member.role, member.status);
      }
      if (member.status !== GroupMemberStatus.DISABLED) throw conflict();
      if (retryDraft) {
        const consumed = await tx.$executeRaw`
          DELETE FROM content_safety_drafts WHERE id=${retryDraft.id}::uuid
            AND user_id=${actorId}::uuid AND kind='GROUP_MANAGEMENT'
            AND target_id=${groupId}::uuid AND updated_at=${retryDraft.updatedAt}
            AND expires_at>CURRENT_TIMESTAMP`;
        if (consumed !== 1) throw conflict();
      }
      await tx.groupMember.update({
        where: { id: member.id },
        data: { status: GroupMemberStatus.ACTIVE, disabledUntil: null },
      });
      await this.record(
        tx,
        groupId,
        actorId,
        userId,
        GroupManagementAction.MEMBER_ENABLED,
        requestId,
        { role: member.role, status: member.status },
        { role: member.role, status: GroupMemberStatus.ACTIVE },
        normalizedReason,
      );
      return this.result(groupId, userId, member.role, GroupMemberStatus.ACTIVE);
    });
  }

  async leave(userId: string, groupId: string, requestId: string) {
    await this.groups.restoreExpired(groupId, userId);
    return this.db.$transaction(async (tx) => {
      await this.lock(tx, groupId);
      const group = await tx.group.findUnique({ where: { id: groupId } });
      const member = await tx.groupMember.findUnique({
        where: { groupId_userId: { groupId, userId } },
      });
      if (!group || !member || group.status !== GroupStatus.ACTIVE) throw hidden();
      if (member.status === GroupMemberStatus.LEFT)
        return this.result(groupId, userId, member.role, member.status);
      if (
        member.status !== GroupMemberStatus.ACTIVE &&
        member.status !== GroupMemberStatus.DISABLED
      )
        throw hidden();
      if (member.role === GroupRole.OWNER) throw conflict();
      await tx.groupMember.update({
        where: { id: member.id },
        data: { status: GroupMemberStatus.LEFT, leftAt: new Date(), disabledUntil: null },
      });
      await this.clearMemberCategories(tx, member.id);
      await this.record(
        tx,
        groupId,
        userId,
        userId,
        GroupManagementAction.MEMBER_LEFT,
        requestId,
        { role: member.role, status: member.status },
        { role: member.role, status: GroupMemberStatus.LEFT },
      );
      return this.result(groupId, userId, member.role, GroupMemberStatus.LEFT);
    });
  }

  async transfer(
    actorId: string,
    groupId: string,
    targetUserId: string,
    confirm: boolean,
    requestId: string,
  ) {
    if (confirm !== true) throw invalid();
    await this.groups.restoreExpired(groupId, actorId);
    return this.db.$transaction(async (tx) => {
      await this.lock(tx, groupId);
      const users = await lockUserIdentities(tx, [actorId, targetUserId]);
      requireActiveIdentity(users, actorId);

      const { group, actor } = await this.actor(tx, groupId, actorId);
      if (group.ownerId === targetUserId && actorId !== targetUserId) {
        const prior = await tx.groupManagementLog.findFirst({
          where: {
            groupId,
            actorId,
            targetUserId,
            action: GroupManagementAction.OWNER_TRANSFERRED,
          },
          orderBy: { createdAt: 'desc' },
        });
        if (!prior) throw forbidden();
        requireActiveIdentity(users, targetUserId);
        return { groupId, ownerId: targetUserId, groupStatus: group.status };
      }
      if (actor.role !== GroupRole.OWNER || group.ownerId !== actorId) throw forbidden();
      if (targetUserId.toLowerCase() === actorId.toLowerCase()) throw conflict();
      const target = await this.target(tx, groupId, targetUserId);
      if (target.status !== GroupMemberStatus.ACTIVE) throw conflict();
      requireActiveIdentity(users, targetUserId);
      await tx.groupMember.update({ where: { id: actor.id }, data: { role: GroupRole.MEMBER } });
      await tx.groupMember.update({ where: { id: target.id }, data: { role: GroupRole.OWNER } });
      await tx.$executeRaw`DELETE FROM group_member_capability_grants WHERE member_id = ${target.id}::uuid`;
      await tx.group.update({ where: { id: groupId }, data: { ownerId: targetUserId } });
      await this.record(
        tx,
        groupId,
        actorId,
        targetUserId,
        GroupManagementAction.OWNER_TRANSFERRED,
        requestId,
        { ownerId: actorId, targetRole: target.role },
        { ownerId: targetUserId, previousOwnerRole: GroupRole.MEMBER },
      );
      return { groupId, ownerId: targetUserId, groupStatus: group.status };
    });
  }

  async dissolve(actorId: string, groupId: string, confirm: boolean, requestId: string) {
    if (confirm !== true) throw invalid();
    return this.db.$transaction(async (tx) => {
      await this.lock(tx, groupId);
      const { group, actor } = await this.actor(tx, groupId, actorId, true);
      if (actor.role !== GroupRole.OWNER || group.ownerId !== actorId) throw forbidden();
      if (group.status === GroupStatus.DISSOLVED)
        return { groupId, ownerId: actorId, groupStatus: group.status };
      await tx.group.update({ where: { id: groupId }, data: { status: GroupStatus.DISSOLVED } });
      await tx.$executeRaw`DELETE FROM group_member_capability_grants WHERE member_id IN (SELECT id FROM group_members WHERE group_id = ${groupId}::uuid)`;
      await tx.$executeRaw`DELETE FROM group_member_category_assignments WHERE category_id IN (SELECT id FROM group_member_categories WHERE group_id = ${groupId}::uuid)`;
      await this.activityLifecycle.endPublishedForDissolvedGroup(
        tx,
        groupId,
        actorId,
        requestId,
        new Date(),
      );
      const publishedPlans = await tx.plan.findMany({
        where: { groupId, status: PlanStatus.PUBLISHED },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      for (const plan of publishedPlans) {
        await tx.plan.update({
          where: { id: plan.id },
          data: { status: PlanStatus.ENDED, endedAt: new Date() },
        });
        await this.audit.write(
          {
            actorId,
            action: 'PLAN_END_GROUP_DISSOLVED',
            targetType: 'Plan',
            targetId: plan.id,
            requestId,
            metadata: { groupId },
          },
          tx,
        );
        await this.outbox.enqueue(
          {
            aggregateType: 'Plan',
            aggregateId: plan.id,
            eventType: 'Plan.Ended',
            version: 1,
            requestId,
            payload: { actorId, planId: plan.id, reason: 'GROUP_DISSOLVED' },
          },
          tx,
        );
      }
      await tx.groupApplication.updateMany({
        where: { groupId, status: 'PENDING' },
        data: { status: 'EXPIRED' },
      });
      // Sign-in/makeup product surfaces are closed; dissolve must not leave dirty OPEN/PENDING rows.
      await tx.checkinSession.updateMany({
        where: { status: 'OPEN', activity: { groupId } },
        data: { status: 'CLOSED', closedAt: new Date() },
      });
      await tx.makeupRequest.updateMany({
        where: { status: { in: ['PENDING', 'APPROVED'] }, activity: { groupId } },
        data: { status: 'EXPIRED' },
      });
      await this.record(
        tx,
        groupId,
        actorId,
        null,
        GroupManagementAction.GROUP_DISSOLVED,
        requestId,
        { status: GroupStatus.ACTIVE },
        { status: GroupStatus.DISSOLVED },
      );
      return { groupId, ownerId: actorId, groupStatus: GroupStatus.DISSOLVED };
    });
  }

  async logs(actorId: string, groupId: string, page: GroupPageDto) {
    const group = await this.db.group.findUnique({ where: { id: groupId } });
    const actor = await this.db.groupMember.findUnique({
      where: { groupId_userId: { groupId, userId: actorId } },
    });
    if (!group || actor?.status !== GroupMemberStatus.ACTIVE) throw hidden();
    if (
      group.status === GroupStatus.DISSOLVED
        ? group.ownerId !== actorId
        : actor.role !== GroupRole.OWNER && actor.role !== GroupRole.ADMIN
    )
      throw forbidden();
    const where = { groupId };
    const [total, rows] = await this.db.$transaction([
      this.db.groupManagementLog.count({ where }),
      this.db.groupManagementLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page.page - 1) * page.pageSize,
        take: page.pageSize,
      }),
    ]);
    return {
      items: rows.map(
        ({
          id,
          actorId: logActorId,
          targetUserId,
          action,
          reason,
          beforeState,
          afterState,
          requestId,
          createdAt,
        }) => ({
          id,
          actorId: logActorId,
          targetUserId,
          action,
          reason,
          beforeState,
          afterState,
          requestId,
          createdAt,
        }),
      ),
      page: page.page,
      pageSize: page.pageSize,
      total,
    };
  }

  async roleBlockers(userId: string): Promise<string[]> {
    const count = await this.db.groupMember.count({
      where: {
        userId,
        status: GroupMemberStatus.ACTIVE,
        role: { in: [GroupRole.OWNER, GroupRole.ADMIN] },
        group: { status: GroupStatus.ACTIVE },
      },
    });
    return count > 0 ? ['GROUP_OWNER_OR_ADMIN'] : [];
  }
}
