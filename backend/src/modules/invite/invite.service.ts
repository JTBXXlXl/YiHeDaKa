import { createHash, randomBytes } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ActivityStatus,
  GroupMemberStatus,
  GroupApplicationStatus,
  GroupRole,
  GroupStatus,
  InviteJoinStatus,
  InviteTargetType,
  Prisma,
  UserStatus,
} from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';
import { ActivityService } from '../activity/activity.service';
import { effectiveActivity } from '../activity/activity-expiry.policy';
import { GroupService } from '../group/group.service';
import type { CreateInviteDto } from './invite.dto';

const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '邀请不存在', HttpStatus.NOT_FOUND);
const forbidden = () => new AppException(ErrorCode.FORBIDDEN, '无操作权限', HttpStatus.FORBIDDEN);
const conflict = () => new AppException(ErrorCode.CONFLICT, '邀请状态冲突', HttpStatus.CONFLICT);
const invalid = () =>
  new AppException(ErrorCode.VALIDATION_FAILED, '邀请参数无效', HttpStatus.BAD_REQUEST);
const DAY = 86_400_000;

@Injectable()
export class InviteService {
  constructor(
    private readonly db: PrismaService,
    private readonly groups: GroupService,
    private readonly activities: ActivityService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  private hash(code: string) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(code)) throw invalid();
    return createHash('sha256').update(code).digest('hex');
  }

  private async event(
    tx: Prisma.TransactionClient,
    inviteId: string,
    eventType: string,
    actorId: string,
    requestId: string,
    payload: Prisma.InputJsonObject = {},
  ) {
    await this.outbox.enqueue(
      {
        aggregateType: 'Invite',
        aggregateId: inviteId,
        eventType,
        version: 1,
        requestId,
        payload: { inviteId, actorId, ...payload },
      },
      tx,
    );
  }

  private async log(
    tx: Prisma.TransactionClient,
    inviteId: string,
    actorId: string,
    action: string,
    requestId: string,
  ) {
    await this.audit.write(
      { actorId, action, targetType: 'Invite', targetId: inviteId, requestId },
      tx,
    );
  }

  async create(actorId: string, body: CreateInviteDto, requestId: string) {
    const expiresAt = body.expiresAt ? new Date(body.expiresAt) : new Date(Date.now() + 7 * DAY);
    const lifetime = expiresAt.getTime() - Date.now();
    if (!Number.isFinite(lifetime) || lifetime < 5 * 60_000 || lifetime > 30 * DAY) throw invalid();
    if (body.targetUserId) {
      const targetUser = await this.db.user.findUnique({
        where: { id: body.targetUserId },
        select: { status: true },
      });
      if (!targetUser || targetUser.status !== UserStatus.ACTIVE) throw hidden();
    }
    if (body.targetType === InviteTargetType.GROUP)
      await this.groups.restoreExpired(body.targetId, actorId);
    const code = randomBytes(32).toString('base64url');
    const invite = await this.db.$transaction(async (tx) => {
      if (body.targetType === InviteTargetType.GROUP) {
        await tx.$queryRaw`SELECT id FROM groups WHERE id = ${body.targetId}::uuid FOR UPDATE`;
        const group = await tx.group.findUnique({ where: { id: body.targetId } });
        const member = await tx.groupMember.findUnique({
          where: { groupId_userId: { groupId: body.targetId, userId: actorId } },
        });
        if (
          !group ||
          group.status !== GroupStatus.ACTIVE ||
          member?.status !== GroupMemberStatus.ACTIVE
        )
          throw hidden();
        if (member.role !== GroupRole.OWNER && member.role !== GroupRole.ADMIN) throw forbidden();
      } else {
        await tx.$queryRaw`SELECT id FROM activities WHERE id = ${body.targetId}::uuid FOR UPDATE`;
        const activity = await tx.activity.findUnique({ where: { id: body.targetId } });
        if (
          !activity ||
          activity.type !== 'CHECKIN' ||
          (Boolean(activity.groupId) && !activity.planId) ||
          activity.creationKey === 'personal-reading-v1' ||
          effectiveActivity(activity, new Date()).status !== ActivityStatus.PUBLISHED
        )
          throw hidden();
        if (activity.ownerId !== actorId) throw forbidden();
        if (activity.groupId) {
          const group = await tx.group.findUnique({ where: { id: activity.groupId } });
          const member = await tx.groupMember.findUnique({
            where: { groupId_userId: { groupId: activity.groupId, userId: actorId } },
          });
          if (group?.status !== GroupStatus.ACTIVE || member?.status !== GroupMemberStatus.ACTIVE)
            throw hidden();
        }
      }
      const row = await tx.invite.create({
        data: {
          codeHash: this.hash(code),
          targetType: body.targetType,
          groupId: body.targetType === InviteTargetType.GROUP ? body.targetId : null,
          activityId: body.targetType === InviteTargetType.ACTIVITY ? body.targetId : null,
          inviterId: actorId,
          targetUserId: body.targetUserId ?? null,
          expiresAt,
          maxUses: body.maxUses ?? null,
        },
      });
      await this.log(tx, row.id, actorId, 'INVITE_CREATE', requestId);
      await this.event(tx, row.id, 'Invite.Created', actorId, requestId, {
        targetType: row.targetType,
        targetId: body.targetId,
      });
      return row;
    });
    return {
      id: invite.id,
      code,
      targetType: invite.targetType,
      targetId: body.targetId,
      status: 'ACTIVE',
      expiresAt: invite.expiresAt,
      maxUses: invite.maxUses,
      usedCount: 0,
    };
  }

  private state(invite: {
    revokedAt: Date | null;
    expiresAt: Date;
    maxUses: number | null;
    usedCount: number;
  }) {
    if (invite.revokedAt) return 'REVOKED';
    if (invite.expiresAt <= new Date()) return 'EXPIRED';
    if (invite.maxUses !== null && invite.usedCount >= invite.maxUses) return 'EXHAUSTED';
    return 'ACTIVE';
  }

  async resolve(actorId: string, code: string) {
    const invite = await this.db.invite.findUnique({ where: { codeHash: this.hash(code) } });
    if (!invite || (invite.targetUserId && invite.targetUserId !== actorId)) throw hidden();
    return this.describe(invite);
  }

  async resolveScene(actorId: string, scene: string) {
    if (!/^[A-Za-z0-9_-]{22}$/.test(scene)) throw invalid();
    const sceneHash = createHash('sha256').update(scene).digest('hex');
    const channel = await this.db.inviteChannel.findUnique({ where: { sceneHash } });
    const invite = channel
      ? await this.db.invite.findUnique({ where: { id: channel.inviteId } })
      : await this.db.invite.findUnique({ where: { sceneHash } });
    if (!invite || (invite.targetUserId && invite.targetUserId !== actorId)) throw hidden();
    return { ...(await this.describe(invite)), channelId: channel?.id ?? null };
  }

  async verifyCarrier(actorId: string, id: string, code: string) {
    const invite = await this.db.invite.findUnique({ where: { id } });
    if (!invite || invite.inviterId !== actorId || invite.codeHash !== this.hash(code))
      throw hidden();
    if (this.state(invite) !== 'ACTIVE') throw conflict();
    const target = invite.groupId
      ? await this.db.group.findUnique({
          where: { id: invite.groupId },
          select: { status: true, name: true },
        })
      : await this.db.activity.findUnique({
          where: { id: invite.activityId! },
          select: { status: true, title: true, endAt: true },
        });
    if (
      !target ||
      (invite.groupId
        ? target.status !== GroupStatus.ACTIVE
        : !('endAt' in target) ||
          effectiveActivity(target, new Date()).status !== ActivityStatus.PUBLISHED)
    )
      throw conflict();
    return { invite, title: 'name' in target ? target.name : target.title };
  }

  async bindScene(id: string, code: string, channelId?: string): Promise<string> {
    const scene = createHash('sha256')
      .update(channelId ? `easyhe:scene:v1:${code}:${channelId}` : `easyhe:scene:v1:${code}`)
      .digest('base64url')
      .slice(0, 22);
    const sceneHash = createHash('sha256').update(scene).digest('hex');
    if (channelId) {
      await this.db.inviteChannel.updateMany({
        where: { id: channelId, inviteId: id, sceneHash: null },
        data: { sceneHash },
      });
      const channel = await this.db.inviteChannel.findUnique({ where: { id: channelId } });
      if (channel?.sceneHash !== sceneHash) throw conflict();
    } else {
      await this.db.invite.updateMany({ where: { id, sceneHash: null }, data: { sceneHash } });
      const invite = await this.db.invite.findUnique({
        where: { id },
        select: { sceneHash: true },
      });
      if (invite?.sceneHash !== sceneHash) throw conflict();
    }
    return scene;
  }

  private async describe(invite: {
    id: string;
    groupId: string | null;
    activityId: string | null;
    targetType: InviteTargetType;
    revokedAt: Date | null;
    expiresAt: Date;
    maxUses: number | null;
    usedCount: number;
  }) {
    const targetId = invite.groupId ?? invite.activityId!;
    const target = invite.groupId
      ? await this.db.group.findUnique({
          where: { id: targetId },
          select: { name: true, status: true, joinPolicy: true },
        })
      : await this.db.activity.findUnique({
          where: { id: targetId },
          select: { title: true, status: true, joinPolicy: true, groupId: true, endAt: true },
        });
    if (!target) throw hidden();
    const usable = invite.groupId
      ? target.status === GroupStatus.ACTIVE
      : 'endAt' in target &&
        effectiveActivity(target, new Date()).status === ActivityStatus.PUBLISHED;
    const status = usable ? this.state(invite) : 'UNAVAILABLE';
    return {
      id: invite.id,
      targetType: invite.targetType,
      targetId,
      targetTitle: 'name' in target ? target.name : target.title,
      joinPolicy: target.joinPolicy,
      status,
      expiresAt: invite.expiresAt,
      maxUses: invite.maxUses,
      usedCount: invite.usedCount,
      requiresGroupMembership: 'groupId' in target ? Boolean(target.groupId) : false,
    };
  }

  async join(actorId: string, code: string, requestId: string, channelId?: string) {
    const hash = this.hash(code);
    const row = await this.db.invite.findUnique({
      where: { codeHash: hash },
      select: { id: true },
    });
    if (!row) throw hidden();
    return this.joinById(actorId, row.id, requestId, channelId);
  }

  async joinScene(actorId: string, scene: string, requestId: string) {
    if (!/^[A-Za-z0-9_-]{22}$/.test(scene)) throw invalid();
    const sceneHash = createHash('sha256').update(scene).digest('hex');
    const channel = await this.db.inviteChannel.findUnique({ where: { sceneHash } });
    const row = channel
      ? { id: channel.inviteId }
      : await this.db.invite.findUnique({ where: { sceneHash }, select: { id: true } });
    if (!row) throw hidden();
    return this.joinById(actorId, row.id, requestId, channel?.id);
  }

  private async joinById(actorId: string, inviteId: string, requestId: string, channelId?: string) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM invites WHERE id = ${inviteId}::uuid FOR UPDATE`;
      const invite = await tx.invite.findUniqueOrThrow({ where: { id: inviteId } });
      if (channelId) {
        const channel = await tx.inviteChannel.findUnique({ where: { id: channelId } });
        if (!channel || channel.inviteId !== inviteId) throw hidden();
      }
      if (invite.targetUserId && invite.targetUserId !== actorId) throw hidden();
      const targetId = invite.groupId ?? invite.activityId!;
      const existing = await tx.inviteClaim.findUnique({
        where: { inviteId_userId: { inviteId: invite.id, userId: actorId } },
      });
      if (existing) {
        let status: string = existing.status;
        if (invite.groupId) {
          const group = await tx.group.findUnique({ where: { id: invite.groupId } });
          if (group?.status !== GroupStatus.ACTIVE) status = 'UNAVAILABLE';
          const member = await tx.groupMember.findUnique({
            where: { groupId_userId: { groupId: invite.groupId, userId: actorId } },
          });
          if (group?.status === GroupStatus.ACTIVE && member?.status === GroupMemberStatus.ACTIVE)
            status = InviteJoinStatus.ACTIVE;
          else if (
            group?.status === GroupStatus.ACTIVE &&
            existing.status === InviteJoinStatus.PENDING
          ) {
            const application = await tx.groupApplication.findFirst({
              where: { groupId: invite.groupId, userId: actorId },
              orderBy: { createdAt: 'desc' },
            });
            if (application?.status === GroupApplicationStatus.REJECTED)
              status = InviteJoinStatus.REJECTED;
            else if (application?.status === GroupApplicationStatus.WITHDRAWN) status = 'WITHDRAWN';
            else if (
              application?.status === GroupApplicationStatus.EXPIRED ||
              (application?.status === GroupApplicationStatus.PENDING &&
                application.expiresAt <= new Date())
            )
              status = 'EXPIRED';
          } else if (
            group?.status === GroupStatus.ACTIVE &&
            existing.status === InviteJoinStatus.ACTIVE &&
            (member?.status === GroupMemberStatus.LEFT ||
              member?.status === GroupMemberStatus.REMOVED)
          ) {
            if (this.state(invite) !== 'ACTIVE') throw conflict();
            const rejoined = await this.groups.joinViaInvite(tx, actorId, targetId, requestId);
            if (rejoined.status === 'ACTIVE') {
              await tx.inviteClaim.update({
                where: { id: existing.id },
                data: { status: InviteJoinStatus.ACTIVE },
              });
              return {
                inviteId: invite.id,
                targetType: invite.targetType,
                targetId,
                status: InviteJoinStatus.ACTIVE,
                claimId: existing.id,
              };
            }
            status = rejoined.status;
          } else if (
            group?.status === GroupStatus.ACTIVE &&
            existing.status === InviteJoinStatus.ACTIVE
          )
            status = 'NO_LONGER_MEMBER';
        }
        return {
          inviteId: invite.id,
          targetType: invite.targetType,
          targetId,
          status,
          claimId: existing.id,
        };
      }
      if (this.state(invite) !== 'ACTIVE') throw conflict();
      const result = invite.groupId
        ? await this.groups.joinViaInvite(tx, actorId, targetId, requestId)
        : await this.activities.joinViaInvite(tx, actorId, targetId, requestId);
      if (!result.changed)
        return {
          inviteId: invite.id,
          targetType: invite.targetType,
          targetId,
          status: result.status,
          claimId: null,
        };
      const claim = await tx.inviteClaim.create({
        data: {
          inviteId: invite.id,
          userId: actorId,
          status: result.status === 'ACTIVE' ? InviteJoinStatus.ACTIVE : InviteJoinStatus.PENDING,
          channelId: channelId ?? null,
          groupApplicationId:
            'applicationId' in result && typeof result.applicationId === 'string'
              ? result.applicationId
              : null,
        },
      });
      await tx.inviteEvent.create({
        data: {
          inviteId: invite.id,
          channelId: channelId ?? null,
          visitorUserId: actorId,
          eventType: result.status === 'ACTIVE' ? 'JOIN_SUCCESS' : 'JOIN_REQUEST',
          dedupeHash: createHash('sha256')
            .update(`claim:${claim.id}:${result.status}`)
            .digest('hex'),
        },
      });
      await tx.invite.update({ where: { id: invite.id }, data: { usedCount: { increment: 1 } } });
      await this.log(
        tx,
        invite.id,
        actorId,
        result.status === 'ACTIVE' ? 'INVITE_JOIN' : 'INVITE_JOIN_REQUEST',
        requestId,
      );
      await this.event(
        tx,
        invite.id,
        result.status === 'ACTIVE' ? 'Invite.Joined' : 'Invite.JoinRequested',
        actorId,
        requestId,
        {
          targetType: invite.targetType,
          targetId,
          userId: actorId,
          claimId: claim.id,
          channelId: channelId ?? null,
        },
      );
      return {
        inviteId: invite.id,
        targetType: invite.targetType,
        targetId,
        status: result.status,
        claimId: claim.id,
      };
    });
  }

  async revoke(actorId: string, id: string, requestId: string) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM invites WHERE id = ${id}::uuid FOR UPDATE`;
      const invite = await tx.invite.findUnique({ where: { id } });
      if (!invite) throw hidden();
      if (invite.inviterId !== actorId) throw hidden();
      if (!invite.revokedAt) {
        await tx.invite.update({ where: { id }, data: { revokedAt: new Date() } });
        await this.log(tx, id, actorId, 'INVITE_REVOKE', requestId);
        await this.event(tx, id, 'Invite.Revoked', actorId, requestId);
      }
      return { id, status: 'REVOKED' };
    });
  }

  async reviewActivity(
    actorId: string,
    inviteId: string,
    claimId: string,
    approve: boolean,
    requestId: string,
  ) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM invites WHERE id = ${inviteId}::uuid FOR UPDATE`;
      const invite = await tx.invite.findUnique({ where: { id: inviteId } });
      if (!invite || invite.targetType !== InviteTargetType.ACTIVITY || !invite.activityId)
        throw hidden();
      const activity = await tx.activity.findUnique({ where: { id: invite.activityId } });
      if (!activity || activity.ownerId !== actorId) throw hidden();
      const claim = await tx.inviteClaim.findUnique({ where: { id: claimId } });
      if (!claim || claim.inviteId !== inviteId) throw hidden();
      if (claim.status !== InviteJoinStatus.PENDING) return { id: claimId, status: claim.status };
      if (approve)
        await this.activities.approveInviteClaim(
          tx,
          actorId,
          invite.activityId,
          claim.userId,
          requestId,
        );
      const status = approve ? InviteJoinStatus.ACTIVE : InviteJoinStatus.REJECTED;
      await tx.inviteClaim.update({ where: { id: claimId }, data: { status } });
      await tx.inviteEvent.create({
        data: {
          inviteId,
          channelId: claim.channelId,
          visitorUserId: claim.userId,
          eventType: approve ? 'JOIN_SUCCESS' : 'REJECTED',
          dedupeHash: createHash('sha256').update(`review:${claim.id}:${status}`).digest('hex'),
        },
      });
      await this.log(
        tx,
        inviteId,
        actorId,
        approve ? 'INVITE_APPROVE' : 'INVITE_REJECT',
        requestId,
      );
      await this.event(
        tx,
        inviteId,
        approve ? 'Invite.JoinApproved' : 'Invite.JoinRejected',
        actorId,
        requestId,
        { claimId, userId: claim.userId },
      );
      return { id: claimId, status };
    });
  }
}
