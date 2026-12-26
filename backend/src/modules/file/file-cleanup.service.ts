import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { FileDeletionReason, FileDeletionStatus, FileStatus, UploadStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';
import { StorageGateway } from './storage.gateway';

const MAX_ATTEMPTS = 5;
const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '文件不存在', HttpStatus.NOT_FOUND);

@Injectable()
export class FileCleanupService {
  private readonly logger = new Logger(FileCleanupService.name);

  constructor(
    private readonly db: PrismaService,
    private readonly storage: StorageGateway,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  /** Recover lease-scoped temporary objects left by a disconnect or process exit. */
  async cleanupExpiredUploadLeases(limit = 50): Promise<number> {
    const cutoff = new Date(Date.now() - 60_000);
    const leases = await this.db.uploadStreamLease.findMany({
      where: { expiresAt: { lte: cutoff } },
      orderBy: { expiresAt: 'asc' },
      take: limit,
    });
    let cleaned = 0;
    for (const lease of leases) {
      try {
        await this.storage.delete(lease.tempObjectKey);
        await this.db.uploadStreamLease.deleteMany({
          where: { id: lease.id, expiresAt: { lte: cutoff } },
        });
        cleaned++;
      } catch (error) {
        this.logger.warn({
          event: 'upload_lease_cleanup_retry',
          leaseId: lease.id,
          errorCode: error instanceof Error ? error.name : 'UNKNOWN_ERROR',
        });
      }
    }
    return cleaned;
  }

  async enqueueExpired(limit = 50): Promise<number> {
    return this.db.$transaction(async (tx) => {
      const candidates = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT s.id FROM upload_sessions s
        LEFT JOIN files f ON f.upload_session_id = s.id
        WHERE NOT EXISTS (SELECT 1 FROM file_deletion_jobs j WHERE j.upload_session_id = s.id)
          AND NOT EXISTS (
            SELECT 1 FROM users u WHERE
              lower(btrim(u.avatar_url)) = f.id::text
              OR substring(lower(btrim(u.avatar_url))
                from '/files/local/([0-9a-f-]{36})(?:[?]|$)') = f.id::text
          )
          AND (
            (s.status = 'PENDING'::"UploadStatus" AND s.expires_at <= CURRENT_TIMESTAMP)
            OR (s.status = 'CANCELED'::"UploadStatus" AND s.expires_at <= CURRENT_TIMESTAMP
                AND (f.id IS NULL OR f.status = 'BLOCKED'::"FileStatus"))
            OR (s.status = 'UPLOADED'::"UploadStatus" AND s.uploaded_at <= CURRENT_TIMESTAMP - INTERVAL '24 hours'
                AND f.status = 'UPLOADED'::"FileStatus")
          )
        ORDER BY s.created_at, s.id LIMIT ${limit} FOR UPDATE OF s SKIP LOCKED
      `;
      let created = 0;
      for (const candidate of candidates) {
        const session = await tx.uploadSession.findUniqueOrThrow({
          where: { id: candidate.id },
          include: { file: true },
        });
        const file = session.file;
        if (file) {
          // Recheck after claiming the session: the candidate snapshot may predate a save.
          // This also protects legacy avatars still marked UPLOADED, without a data backfill.
          const references = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT id FROM users WHERE
              lower(btrim(avatar_url)) = ${file.id}::text
              OR substring(lower(btrim(avatar_url))
                from '/files/local/([0-9a-f-]{36})(?:[?]|$)') = ${file.id}::text
            LIMIT 1`;
          if (references.length) continue;
          const changed = await tx.file.updateMany({
            where: { id: file.id, status: { in: [FileStatus.UPLOADED, FileStatus.BLOCKED] } },
            data: { status: FileStatus.DELETING },
          });
          if (changed.count !== 1) continue;
        }
        const reason =
          session.status === UploadStatus.PENDING
            ? FileDeletionReason.EXPIRED_PENDING
            : session.status === UploadStatus.CANCELED
              ? FileDeletionReason.CANCELED
              : FileDeletionReason.UNBOUND_24H;
        if (session.status === UploadStatus.PENDING)
          await tx.uploadSession.update({
            where: { id: session.id },
            data: { status: UploadStatus.EXPIRED },
          });
        const jobId = randomUUID();
        const requestId = `cleanup_${jobId}`;
        await tx.fileDeletionJob.create({
          data: {
            id: jobId,
            uploadSessionId: session.id,
            fileId: file?.id,
            reason,
            requestId,
          },
        });
        await this.audit.write(
          {
            action: 'FILE_DELETION_REQUESTED',
            targetType: file ? 'File' : 'UploadSession',
            targetId: file?.id ?? session.id,
            requestId,
            metadata: { reason },
          },
          tx,
        );
        await this.outbox.enqueue(
          {
            aggregateType: 'FileDeletionJob',
            aggregateId: jobId,
            eventType: 'File.DeletionRequested',
            version: 1,
            payload: { jobId, sessionId: session.id, fileId: file?.id ?? null, reason },
            requestId,
          },
          tx,
        );
        created++;
      }
      return created;
    });
  }

  async requestCompliance(
    fileId: string,
    actor: { adminId?: string; userId?: string },
    reasonText: string,
    requestId: string,
  ) {
    return this.db.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string }>
      >`SELECT id FROM files WHERE id = ${fileId}::uuid FOR UPDATE`;
      if (!locked[0]) throw hidden();
      const file = await tx.file.findUniqueOrThrow({ where: { id: fileId } });
      if (file.status === FileStatus.DELETED || file.status === FileStatus.DELETING) {
        const existing = await tx.fileDeletionJob.findUnique({
          where: { uploadSessionId: file.uploadSessionId },
        });
        if (!existing) throw hidden();
        return { id: existing.id, status: existing.status };
      }
      const existing = await tx.fileDeletionJob.findUnique({
        where: { uploadSessionId: file.uploadSessionId },
      });
      if (existing)
        throw new AppException(ErrorCode.CONFLICT, '文件已有清理任务', HttpStatus.CONFLICT);
      const jobId = randomUUID();
      await tx.file.update({ where: { id: file.id }, data: { status: FileStatus.DELETING } });
      await tx.fileDeletionJob.create({
        data: {
          id: jobId,
          uploadSessionId: file.uploadSessionId,
          fileId: file.id,
          reason: FileDeletionReason.COMPLIANCE,
          requestId,
          requestedByAdminId: actor.adminId,
          requestedByUserId: actor.userId,
        },
      });
      await this.audit.write(
        {
          actorId: actor.userId,
          action: 'FILE_COMPLIANCE_DELETION_REQUESTED',
          targetType: 'File',
          targetId: file.id,
          requestId,
          metadata: {
            adminId: actor.adminId ?? '',
            userId: actor.userId ?? '',
            reason: reasonText,
          },
        },
        tx,
      );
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
            reason: FileDeletionReason.COMPLIANCE,
          },
          requestId,
        },
        tx,
      );
      return { id: jobId, status: FileDeletionStatus.PENDING };
    });
  }

  async processDue(limit = 10): Promise<number> {
    let processed = 0;
    for (let i = 0; i < limit; i++) {
      const job = await this.claim();
      if (!job) break;
      try {
        const session = await this.db.uploadSession.findUniqueOrThrow({
          where: { id: job.uploadSessionId },
        });
        if (job.fileId) {
          const processing = await this.db.videoProcessingJob.findUnique({
            where: { fileId: job.fileId },
          });
          if (processing?.coverObjectKey) await this.storage.delete(processing.coverObjectKey);
        }
        await this.storage.delete(session.objectKey);
        if (session.objectKey.startsWith('sealed/'))
          await this.storage.delete(session.objectKey.replace(/^sealed\/[0-9a-f-]{36}\//, ''));
        await this.db.$transaction(async (tx) => {
          if (job.fileId) {
            const changed = await tx.file.updateMany({
              where: { id: job.fileId, status: FileStatus.DELETING },
              data: { status: FileStatus.DELETED, deletedAt: new Date() },
            });
            if (changed.count !== 1) throw new Error('FILE_DELETION_STATE_CONFLICT');
          }
          if (
            job.reason !== FileDeletionReason.COMPLIANCE &&
            job.reason !== FileDeletionReason.ACCOUNT_DELETION
          )
            await tx.uploadSession.updateMany({
              where: {
                id: job.uploadSessionId,
                status: { in: [UploadStatus.UPLOADED, UploadStatus.CANCELED] },
              },
              data: { status: UploadStatus.EXPIRED },
            });
          await tx.fileDeletionJob.update({
            where: { id: job.id },
            data: {
              status: FileDeletionStatus.COMPLETED,
              completedAt: new Date(),
              leaseUntil: null,
              lastErrorCode: null,
            },
          });
          await this.audit.write(
            {
              action: 'FILE_PHYSICALLY_DELETED',
              targetType: job.fileId ? 'File' : 'UploadSession',
              targetId: job.fileId ?? job.uploadSessionId,
              requestId: job.requestId,
              metadata: { reason: job.reason },
            },
            tx,
          );
          await this.outbox.enqueue(
            {
              aggregateType: 'FileDeletionJob',
              aggregateId: job.id,
              eventType: 'File.Deleted',
              version: 1,
              payload: {
                jobId: job.id,
                sessionId: job.uploadSessionId,
                fileId: job.fileId,
                reason: job.reason,
              },
              requestId: job.requestId,
            },
            tx,
          );
        });
        processed++;
      } catch (error) {
        const attempts = job.attempts;
        const dead = attempts >= MAX_ATTEMPTS;
        await this.db.fileDeletionJob.update({
          where: { id: job.id },
          data: {
            status: dead ? FileDeletionStatus.DEAD_LETTER : FileDeletionStatus.FAILED,
            leaseUntil: null,
            nextAttemptAt: new Date(Date.now() + Math.min(60, 2 ** (attempts - 1)) * 60_000),
            lastErrorCode: error instanceof Error ? error.name.slice(0, 64) : 'UNKNOWN_ERROR',
          },
        });
        this.logger.error({
          event: dead ? 'file_cleanup_dead_lettered' : 'file_cleanup_retry',
          jobId: job.id,
          attempts,
        });
      }
    }
    return processed;
  }

  private async claim() {
    return this.db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM file_deletion_jobs
        WHERE (status IN ('PENDING'::"FileDeletionStatus", 'FAILED'::"FileDeletionStatus") AND next_attempt_at <= CURRENT_TIMESTAMP)
           OR (status = 'RUNNING'::"FileDeletionStatus" AND lease_until <= CURRENT_TIMESTAMP)
        ORDER BY next_attempt_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
      `;
      if (!rows[0]) return null;
      const current = await tx.fileDeletionJob.findUniqueOrThrow({ where: { id: rows[0].id } });
      if (current.attempts >= MAX_ATTEMPTS) {
        await tx.fileDeletionJob.update({
          where: { id: current.id },
          data: { status: FileDeletionStatus.DEAD_LETTER, leaseUntil: null },
        });
        return null;
      }
      return tx.fileDeletionJob.update({
        where: { id: current.id },
        data: {
          status: FileDeletionStatus.RUNNING,
          attempts: { increment: 1 },
          leaseUntil: new Date(Date.now() + 120_000),
        },
      });
    });
  }

  async replay(jobId: string): Promise<boolean> {
    return this.db.$transaction(async (tx) => {
      const updated = await tx.fileDeletionJob.updateMany({
        where: { id: jobId, status: FileDeletionStatus.DEAD_LETTER },
        data: {
          status: FileDeletionStatus.PENDING,
          attempts: 0,
          nextAttemptAt: new Date(),
          leaseUntil: null,
          lastErrorCode: null,
        },
      });
      if (updated.count !== 1) return false;
      const requestId = `file_replay_${randomUUID()}`;
      await this.audit.write(
        {
          action: 'FILE_DELETION_REPLAYED',
          targetType: 'FileDeletionJob',
          targetId: jobId,
          requestId,
        },
        tx,
      );
      await this.outbox.enqueue(
        {
          aggregateType: 'FileDeletionJob',
          aggregateId: jobId,
          eventType: 'File.DeletionReplayed',
          version: 1,
          payload: { jobId },
          requestId,
        },
        tx,
      );
      return true;
    });
  }
}
