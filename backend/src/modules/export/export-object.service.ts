import { Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { StorageGateway } from '../file/storage.gateway';

export const EXPORT_UPLOAD_LEASE_MS = 90_000;
const HEARTBEAT_MS = 10_000;
const DELETE_LEASE_MS = 30_000;

/** Durable upload intent + fenced publication; storage I/O never holds DB locks. */
export class ExportObjectService {
  private readonly logger = new Logger(ExportObjectService.name);
  constructor(
    private readonly db: PrismaService,
    private readonly storage: StorageGateway,
  ) {}

  private async now(tx: Prisma.TransactionClient = this.db) {
    const [row] = await tx.$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp() AS now`;
    return row.now;
  }

  async begin(jobId: string) {
    return this.db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ status: string }>>`
        SELECT status FROM export_jobs WHERE id = ${jobId}::uuid FOR UPDATE`;
      if (rows[0]?.status !== 'PROCESSING') return null;
      const id = randomUUID();
      const now = await this.now(tx);
      return tx.exportObject.create({
        data: {
          id,
          jobId,
          objectKey: `exports/${jobId}/${id}.xlsx`,
          leaseUntil: new Date(now.getTime() + EXPORT_UPLOAD_LEASE_MS),
        },
      });
    });
  }

  async renew(id: string): Promise<boolean> {
    const changed = await this.db.$executeRaw`
      UPDATE export_objects SET lease_until = clock_timestamp() + (${EXPORT_UPLOAD_LEASE_MS} * INTERVAL '1 millisecond'),
        updated_at = clock_timestamp()
      WHERE id = ${id}::uuid AND state = 'UPLOADING' AND lease_until > clock_timestamp()`;
    return changed === 1;
  }

  keepAlive(id: string): () => Promise<void> {
    let running: Promise<void> | undefined;
    const timer = setInterval(() => {
      running ??= this.renew(id)
        .then(() => undefined)
        .catch((error: unknown) => {
          this.logger.warn({
            event: 'export_upload_lease_failed',
            id,
            errorCode: error instanceof Error ? error.name : 'UNKNOWN_ERROR',
          });
        })
        .finally(() => {
          running = undefined;
        });
    }, HEARTBEAT_MS);
    return async () => {
      clearInterval(timer);
      await running;
    };
  }

  /** Caller holds the job row lock. Expired/reclaimed uploads cannot publish. */
  async publish(tx: Prisma.TransactionClient, id: string): Promise<boolean> {
    const changed = await tx.$executeRaw`
      UPDATE export_objects SET state = 'PUBLISHED', updated_at = clock_timestamp()
      WHERE id = ${id}::uuid AND state = 'UPLOADING' AND lease_until > clock_timestamp()`;
    return changed === 1;
  }

  async abandon(id: string): Promise<void> {
    const now = await this.now();
    await this.db.exportObject.updateMany({
      where: { id, state: 'UPLOADING' },
      data: { state: 'CLEANUP_PENDING', leaseUntil: now, nextCleanupAt: now },
    });
    await this.clean(id);
  }

  async reconcile(): Promise<void> {
    const now = await this.now();
    const rows = await this.db.exportObject.findMany({
      where: {
        state: { in: ['UPLOADING', 'CLEANUP_PENDING'] },
        leaseUntil: { lte: now },
        nextCleanupAt: { lte: now },
      },
      select: { id: true },
      orderBy: [{ nextCleanupAt: 'asc' }, { id: 'asc' }],
      take: 100,
    });
    for (const row of rows) {
      try {
        await this.clean(row.id);
      } catch (error) {
        this.logger.error({
          event: 'export_object_reconcile_failed',
          id: row.id,
          errorCode: error instanceof Error ? error.name : 'UNKNOWN_ERROR',
        });
      }
    }
  }

  async clean(id: string): Promise<boolean> {
    const existing = await this.db.exportObject.findUnique({
      where: { id },
      select: { jobId: true },
    });
    if (!existing) return false;
    const claim = await this.db.$transaction(async (tx) => {
      // Same lock order as publication: job then object. State change fences any
      // delayed publisher before deleting outside this short transaction.
      await tx.$queryRaw`SELECT id FROM export_jobs WHERE id = ${existing.jobId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM export_objects WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await tx.exportObject.findUnique({ where: { id } });
      const job = await tx.exportJob.findUnique({
        where: { id: existing.jobId },
        select: { objectKey: true },
      });
      const now = await this.now(tx);
      if (
        !row ||
        !job ||
        job.objectKey === row.objectKey ||
        row.state === 'PUBLISHED' ||
        row.leaseUntil > now ||
        row.nextCleanupAt > now
      )
        return null;
      const leaseUntil = new Date(now.getTime() + DELETE_LEASE_MS);
      await tx.exportObject.update({
        where: { id },
        data: {
          state: 'CLEANUP_PENDING',
          leaseUntil,
          cleanupCount: { increment: 1 },
        },
      });
      return { ...row, leaseUntil };
    });
    if (!claim) return false;
    try {
      await this.storage.delete(claim.objectKey);
      const now = await this.now();
      await this.db.exportObject.updateMany({
        where: { id, state: 'CLEANUP_PENDING', leaseUntil: claim.leaseUntil },
        data: {
          leaseUntil: now,
          lastDeletedAt: now,
          lastErrorCode: null,
          nextCleanupAt: new Date(now.getTime() + 3_600_000),
        },
      });
      // Retain the tombstone and periodically repeat deletion. A remote write
      // completing after a timeout/crash must not become untracked again.
      this.logger.log({ event: 'export_object_deleted', id, jobId: claim.jobId });
      return true;
    } catch (error) {
      const now = await this.now();
      const errorCode = error instanceof Error ? error.name.slice(0, 80) : 'UNKNOWN_ERROR';
      await this.db.exportObject.updateMany({
        where: { id, state: 'CLEANUP_PENDING', leaseUntil: claim.leaseUntil },
        data: {
          leaseUntil: now,
          nextCleanupAt: new Date(now.getTime() + 60_000),
          lastErrorCode: errorCode,
        },
      });
      this.logger.warn({ event: 'export_object_delete_failed', id, jobId: claim.jobId, errorCode });
      return false;
    }
  }
}
