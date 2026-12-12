import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { VideoProcessingStatus } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { StorageGateway } from './storage.gateway';
import { createVideoCover } from './video-cover';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';

@Injectable()
export class VideoProcessingService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(VideoProcessingService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly db: PrismaService,
    private readonly storage: StorageGateway,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.tick(), 30_000);
    void this.tick();
  }
  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.processDue();
    } catch (error) {
      this.logger.error({
        event: 'video_cover_tick_failed',
        errorCode: error instanceof Error ? error.name : 'UNKNOWN_ERROR',
      });
    } finally {
      this.running = false;
    }
  }

  async processDue(limit = 10): Promise<number> {
    let completed = 0;
    for (let i = 0; i < limit; i++) {
      const job = await this.claim();
      if (!job) break;
      try {
        const file = await this.db.file.findUniqueOrThrow({ where: { id: job.fileId } });
        if (file.status !== 'UPLOADED' && file.status !== 'BOUND')
          throw new Error('VIDEO_FILE_NOT_ACTIVE');
        const coverObjectKey = await this.storage.putCover(file.id, createVideoCover());
        const current = await this.db.file.findUniqueOrThrow({ where: { id: file.id } });
        if (current.status !== 'UPLOADED' && current.status !== 'BOUND') {
          await this.storage.delete(coverObjectKey);
          throw new Error('VIDEO_FILE_NOT_ACTIVE');
        }
        await this.db.$transaction(async (tx) => {
          await tx.videoProcessingJob.update({
            where: { id: job.id },
            data: {
              coverStatus: VideoProcessingStatus.READY,
              coverObjectKey,
              leaseUntil: null,
              lastErrorCode: null,
            },
          });
          const requestId = `video_cover_${job.id}`;
          await this.audit.write(
            { action: 'VIDEO_COVER_READY', targetType: 'File', targetId: file.id, requestId },
            tx,
          );
          await this.outbox.enqueue(
            {
              aggregateType: 'File',
              aggregateId: file.id,
              eventType: 'Video.CoverReady',
              version: 1,
              payload: { fileId: file.id, jobId: job.id },
              requestId,
            },
            tx,
          );
        });
        completed++;
      } catch (error) {
        const dead = job.attempts >= 5;
        await this.db.videoProcessingJob.update({
          where: { id: job.id },
          data: {
            coverStatus: dead ? VideoProcessingStatus.DEAD_LETTER : VideoProcessingStatus.FAILED,
            leaseUntil: null,
            nextAttemptAt: new Date(Date.now() + Math.min(60, 2 ** (job.attempts - 1)) * 60_000),
            lastErrorCode: error instanceof Error ? error.name.slice(0, 64) : 'UNKNOWN_ERROR',
          },
        });
        this.logger.error({
          event: dead ? 'video_cover_dead_lettered' : 'video_cover_retry',
          jobId: job.id,
          attempts: job.attempts,
        });
      }
    }
    return completed;
  }

  private async claim() {
    return this.db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM video_processing_jobs
        WHERE (cover_status IN ('PENDING'::"VideoProcessingStatus", 'FAILED'::"VideoProcessingStatus") AND next_attempt_at <= CURRENT_TIMESTAMP)
           OR (cover_status = 'RUNNING'::"VideoProcessingStatus" AND lease_until <= CURRENT_TIMESTAMP)
        ORDER BY next_attempt_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
      `;
      if (!rows[0]) return null;
      const current = await tx.videoProcessingJob.findUniqueOrThrow({ where: { id: rows[0].id } });
      if (current.attempts >= 5) {
        await tx.videoProcessingJob.update({
          where: { id: current.id },
          data: { coverStatus: VideoProcessingStatus.DEAD_LETTER, leaseUntil: null },
        });
        return null;
      }
      return tx.videoProcessingJob.update({
        where: { id: current.id },
        data: {
          coverStatus: VideoProcessingStatus.RUNNING,
          attempts: { increment: 1 },
          leaseUntil: new Date(Date.now() + 120_000),
        },
      });
    });
  }
}
