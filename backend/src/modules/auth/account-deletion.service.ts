import { randomUUID } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ExportStatus,
  FileDeletionReason,
  FileDeletionStatus,
  FileStatus,
  GroupMemberStatus,
  GroupRole,
  GroupStatus,
  PhoneBindingStatus,
  Prisma,
  UserStatus,
} from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { lockUserIdentities } from '../../common/db/lock-user-identities';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';
import type { AccountDeletionPreflightDto, AccountDeletionResultDto } from './account-deletion.dto';

const ANON_NICKNAME = '已注销用户';
const SCRUBBED_CIPHER = 'scrubbed';
const SCRUBBED_MASK = '****';

@Injectable()
export class AccountDeletionService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  async preflight(userId: string): Promise<AccountDeletionPreflightDto> {
    const user = await this.db.user.findUnique({ where: { id: userId } });
    if (!user || user.status === UserStatus.DELETED)
      throw new AppException(ErrorCode.ACCOUNT_ALREADY_DELETED, '账号已注销', HttpStatus.CONFLICT);
    const { blockers, groupOwnerIds, groupAdminIds } = await this.collectBlockers(userId);
    return {
      canDelete: blockers.length === 0,
      blockers,
      groupOwnerIds: groupOwnerIds.length ? groupOwnerIds : undefined,
      groupAdminIds: groupAdminIds.length ? groupAdminIds : undefined,
    };
  }

  async confirm(
    userId: string,
    confirm: boolean,
    requestId: string,
  ): Promise<AccountDeletionResultDto> {
    if (confirm !== true)
      throw new AppException(ErrorCode.VALIDATION_FAILED, '须确认注销', HttpStatus.BAD_REQUEST);

    return this.db.$transaction(
      async (tx) => {
        await lockUserIdentities(tx, [userId]);
        const existing = await tx.user.findUnique({ where: { id: userId } });
        if (!existing)
          throw new AppException(ErrorCode.RESOURCE_NOT_FOUND, '资源不存在', HttpStatus.NOT_FOUND);
        if (existing.status === UserStatus.DELETED) {
          return {
            id: userId,
            status: 'DELETED' as const,
            deletedAt: (existing.deletedAt ?? new Date()).toISOString(),
          };
        }
        // The preflight is advisory. Recheck every blocker on this transaction
        // after acquiring the same user lock as management identity writers.
        const { blockers } = await this.collectBlockers(userId, tx);
        if (blockers.length)
          throw new AppException(
            ErrorCode.ACCOUNT_DELETION_BLOCKED,
            '账号暂不可注销',
            HttpStatus.CONFLICT,
            { blockers },
          );
        const now = new Date();
        const tombstoneOpenid = `deleted:${userId}`;
        const locked = await tx.user.updateMany({
          where: { id: userId, status: { not: UserStatus.DELETED } },
          data: {
            status: UserStatus.DELETED,
            deletedAt: now,
            nickname: ANON_NICKNAME,
            avatarUrl: null,
            bio: null,
            openid: tombstoneOpenid,
            unionid: null,
          },
        });
        if (!locked.count)
          throw new AppException(
            ErrorCode.ACCOUNT_ALREADY_DELETED,
            '账号已注销',
            HttpStatus.CONFLICT,
          );

        await tx.authSession.updateMany({
          where: { userId, revokedAt: null },
          data: { revokedAt: now },
        });

        await tx.userPhoneBinding.updateMany({
          where: { userId },
          data: {
            status: PhoneBindingStatus.UNBOUND,
            unboundAt: now,
            phoneCiphertext: SCRUBBED_CIPHER,
            phoneHash: this.scrubHash(userId),
            phoneMasked: SCRUBBED_MASK,
          },
        });

        await tx.platformUserRole.deleteMany({ where: { userId } });
        await tx.$executeRaw`DELETE FROM content_safety_drafts WHERE user_id=${userId}::uuid`;
        await tx.inboxMessage.deleteMany({ where: { userId } });
        await tx.$executeRaw`
          DELETE FROM reminder_rules WHERE user_id=${userId}::uuid`;
        await tx.$executeRaw`
          DELETE FROM wechat_subscription_grants WHERE user_id=${userId}::uuid`;
        await tx.$executeRaw`
          UPDATE user_reminder_preferences SET incomplete_opt_out=true, updated_at=now()
          WHERE user_id=${userId}::uuid`;

        await tx.exportJob.updateMany({
          where: {
            creatorId: userId,
            status: { in: [ExportStatus.PENDING, ExportStatus.PROCESSING] },
          },
          data: { status: ExportStatus.CANCELLED, finishedAt: now },
        });

        await tx.feedbackTicket.updateMany({
          where: { userId },
          data: {
            contactPhoneCiphertext: null,
            contactPhoneMasked: null,
          },
        });

        await tx.$executeRaw`
          UPDATE submission_locations sl
          SET latitude=NULL, longitude=NULL, address=NULL, accuracy_meters=NULL
          FROM checkin_submission_versions v
          JOIN checkin_submissions s ON s.id=v.submission_id
          WHERE sl.submission_version_id=v.id AND s.user_id=${userId}::uuid`;

        const files = await tx.file.findMany({
          where: {
            ownerId: userId,
            status: { in: [FileStatus.UPLOADED, FileStatus.BOUND, FileStatus.DELETING] },
          },
          select: { id: true, uploadSessionId: true, status: true },
        });
        for (const file of files) {
          const existingJob = await tx.fileDeletionJob.findUnique({
            where: { uploadSessionId: file.uploadSessionId },
          });
          if (existingJob) continue;
          if (file.status !== FileStatus.DELETING)
            await tx.file.update({
              where: { id: file.id },
              data: { status: FileStatus.DELETING },
            });
          const jobId = randomUUID();
          await tx.fileDeletionJob.create({
            data: {
              id: jobId,
              uploadSessionId: file.uploadSessionId,
              fileId: file.id,
              reason: FileDeletionReason.ACCOUNT_DELETION,
              status: FileDeletionStatus.PENDING,
              requestId,
              requestedByUserId: userId,
            },
          });
          await this.outbox.enqueue(
            {
              aggregateType: 'FileDeletionJob',
              aggregateId: jobId,
              eventType: 'File.DeletionRequested',
              version: 1,
              payload: {
                jobId,
                sessionId: file.uploadSessionId,
                fileId: file.id,
                reason: FileDeletionReason.ACCOUNT_DELETION,
              },
              requestId,
            },
            tx,
          );
        }

        await this.audit.write(
          {
            actorId: userId,
            action: 'AUTH_ACCOUNT_DELETED',
            targetType: 'User',
            targetId: userId,
            requestId,
            metadata: { blockersCleared: true },
          },
          tx,
        );
        await this.outbox.enqueue(
          {
            aggregateType: 'User',
            aggregateId: userId,
            eventType: 'Auth.AccountDeleted',
            version: 1,
            payload: { userId },
            requestId,
          },
          tx,
        );
        return { id: userId, status: 'DELETED' as const, deletedAt: now.toISOString() };
      },
      // A waiter must see the identity writer's committed blockers after the lock.
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  }

  private scrubHash(userId: string): string {
    // 64-char placeholder unique per user to avoid ACTIVE hash collisions if any row stays ACTIVE.
    const hex = userId.replace(/-/g, '').padEnd(64, '0').slice(0, 64);
    return hex;
  }

  private async collectBlockers(
    userId: string,
    client: Prisma.TransactionClient | PrismaService = this.db,
  ) {
    const blockers: string[] = [];
    const memberships = await client.groupMember.findMany({
      where: {
        userId,
        status: GroupMemberStatus.ACTIVE,
        role: { in: [GroupRole.OWNER, GroupRole.ADMIN] },
        group: { status: GroupStatus.ACTIVE },
      },
      select: { groupId: true, role: true },
    });
    const groupOwnerIds = memberships
      .filter((row) => row.role === GroupRole.OWNER)
      .map((row) => row.groupId);
    const groupAdminIds = memberships
      .filter((row) => row.role === GroupRole.ADMIN)
      .map((row) => row.groupId);
    if (groupOwnerIds.length) blockers.push('GROUP_OWNER');
    if (groupAdminIds.length) blockers.push('GROUP_ADMIN');

    const roles = await client.platformUserRole.count({ where: { userId } });
    if (roles > 0) blockers.push('PLATFORM_ROLE');

    const openTickets = await client.feedbackTicket.count({
      where: {
        assigneeId: userId,
        status: { in: ['OPEN', 'IN_PROGRESS', 'WAITING_USER'] },
      },
    });
    if (openTickets > 0) blockers.push('OPEN_FEEDBACK_ASSIGNEE');

    return { blockers, groupOwnerIds, groupAdminIds };
  }
}
