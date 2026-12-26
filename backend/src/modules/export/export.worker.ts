import { InjectQueue, OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import type { ExportObject } from '@prisma/client';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import ExcelJS from 'exceljs';
import { PrismaService } from '../../database/prisma.service';
import { AppException } from '../../common/errors/app.exception';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { EXPORT_QUEUE } from '../../infrastructure/queue/queue.constants';
import { StorageGateway } from '../file/storage.gateway';
import { SummaryService } from '../statistics/summary.service';
import { SummarySort, type SummaryRangeDto } from '../statistics/summary.dto';
import { GroupCompletionStatisticsService } from '../statistics/group-completion-statistics.service';
import {
  GroupCompletionStatsQueryDto,
  GroupCompletionStatsScope,
  GroupCompletionStatsPeriod,
} from '../statistics/group-completion-statistics.dto';
import { ExportField, ExportType, exportFieldHeader } from './export.dto';
import { ExportService } from './export.service';
import { ExportSourceService } from './export-source.service';
import { ExportObjectService } from './export-object.service';

export const exportCell = (value: unknown): string | number => {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'number') return value;
  const text = (typeof value === 'string' ? value : '').replace(/[\r\n\t]/g, ' ');
  return /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
};

/** 导出列去掉 +86 等国家码前缀，只保留脱敏号码本体。 */
export const exportMaskedPhone = (value: unknown): string => {
  if (typeof value !== 'string') return '';
  return value.replace(/^\+\d{1,4}\s*/, '').trim();
};

const exportValue = (row: Record<string, unknown>, field: ExportField): unknown => {
  const key =
    field === ExportField.ACTIVITY_TITLE
      ? 'title'
      : field.toLowerCase().replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
  const value = row[key];
  if (field === ExportField.PHONE_MASKED) return exportMaskedPhone(value);
  return value;
};

@Injectable()
export class ExportScheduler implements OnModuleInit {
  constructor(@InjectQueue(EXPORT_QUEUE) private readonly queue: Queue) {}
  async onModuleInit() {
    await this.queue.upsertJobScheduler(
      'export-reconcile-v1',
      { every: 60_000 },
      {
        name: 'reconcile',
        data: {},
        opts: { removeOnComplete: 10, removeOnFail: 100 },
      },
    );
  }
}

@Processor(EXPORT_QUEUE, { concurrency: 2 })
export class ExportWorker extends WorkerHost {
  private readonly logger = new Logger(ExportWorker.name);
  private readonly groupStats: GroupCompletionStatisticsService;
  private readonly objects: ExportObjectService;
  constructor(
    private readonly db: PrismaService,
    private readonly summary: SummaryService,
    private readonly storage: StorageGateway,
    private readonly exports: ExportService,
    private readonly audit: AuditService,
    private readonly source: ExportSourceService,
  ) {
    super();
    this.groupStats = new GroupCompletionStatisticsService(db);
    this.objects = new ExportObjectService(db, storage);
  }

  async process(job: Job<{ id?: string }>): Promise<void> {
    if (job.name === 'reconcile') {
      await this.objects.reconcile();
      const pending = await this.db.exportJob.findMany({
        where: { status: 'PENDING' },
        select: { id: true },
        take: 100,
        orderBy: { createdAt: 'asc' },
      });
      for (const row of pending) await this.exports.enqueue(row.id);
      const stale = await this.db.exportJob.findMany({
        where: { status: 'PROCESSING', updatedAt: { lt: new Date(Date.now() - 60 * 60_000) } },
        select: { id: true, creatorId: true },
        take: 100,
      });
      for (const row of stale) {
        const queued = await this.exports.queueState(row.id);
        if (!queued || queued === 'failed') {
          await this.db.$transaction(async (tx) => {
            const changed = await tx.exportJob.updateMany({
              where: { id: row.id, status: 'PROCESSING' },
              data: { status: 'FAILED', errorCode: 'QUEUE_JOB_LOST', finishedAt: new Date() },
            });
            if (changed.count)
              await this.audit.write(
                {
                  actorId: row.creatorId,
                  action: 'EXPORT_FAILED',
                  targetType: 'EXPORT_JOB',
                  targetId: row.id,
                  requestId: `export-worker-${row.id}`,
                  metadata: { errorCode: 'QUEUE_JOB_LOST' },
                },
                tx,
              );
          });
          this.logger.error({
            event: 'export_dead_lettered',
            id: row.id,
            errorCode: 'QUEUE_JOB_LOST',
          });
        }
      }
      const expired = await this.db.exportJob.findMany({
        where: { status: 'SUCCEEDED', expiresAt: { lte: new Date() } },
        select: { id: true, creatorId: true },
        take: 100,
      });
      for (const row of expired) {
        await this.db.$transaction(async (tx) => {
          const changed = await tx.exportJob.updateMany({
            where: { id: row.id, status: 'SUCCEEDED' },
            data: { status: 'EXPIRED' },
          });
          if (changed.count)
            await this.audit.write(
              {
                actorId: row.creatorId,
                action: 'EXPORT_EXPIRED',
                targetType: 'EXPORT_JOB',
                targetId: row.id,
                requestId: `export-worker-${row.id}`,
              },
              tx,
            );
        });
      }
      const deleting = await this.db.exportJob.findMany({
        where: { status: 'EXPIRED', objectKey: { not: null } },
        select: { id: true, objectKey: true },
        take: 100,
      });
      for (const row of deleting) {
        if (row.objectKey) await this.storage.delete(row.objectKey);
        await this.db.$transaction(async (tx) => {
          await tx.exportJob.updateMany({
            where: { id: row.id, status: 'EXPIRED', objectKey: row.objectKey },
            data: { objectKey: null },
          });
          await tx.exportObject.updateMany({
            where: { jobId: row.id, objectKey: row.objectKey ?? undefined, state: 'PUBLISHED' },
            data: { state: 'CLEANUP_PENDING', leaseUntil: new Date(), nextCleanupAt: new Date() },
          });
        });
      }
      return;
    }
    const id = job.data.id;
    if (!id) return;
    const row = await this.db.exportJob.findUnique({ where: { id } });
    if (!row || !['PENDING', 'PROCESSING'].includes(row.status)) return;
    if (row.status === 'PENDING') {
      const acquired = await this.db.exportJob.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: 'PROCESSING', startedAt: new Date(), errorCode: null },
      });
      if (!acquired.count) return;
    }
    const directory = await mkdtemp(join(tmpdir(), 'easyhe-export-'));
    const path = join(directory, 'export.xlsx');
    let objectKey: string | null = null;
    let upload: ExportObject | null = null;
    let stopLease: (() => Promise<void>) | undefined;
    let workbook: ExcelJS.stream.xlsx.WorkbookWriter | undefined;
    let committed = false;
    try {
      await this.exports.assertAccess(row.creatorId, row, `worker-${id}`);
      const fields = row.fields as ExportField[];
      const filters = row.filters as {
        from: string;
        to: string;
        memberId?: string;
        incompleteOnly?: boolean;
        categoryId?: string;
        scopeType?: GroupCompletionStatsScope;
        scopeId?: string;
        periodType?: GroupCompletionStatsPeriod;
      };
      const sorts = row.sorts as { sort?: SummarySort } | null;
      workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
        filename: path,
        useStyles: false,
        useSharedStrings: false,
      });
      const sheet = workbook.addWorksheet('导出');
      sheet
        .addRow(
          fields.map((field) => exportCell(exportFieldHeader(field, row.exportType as ExportType))),
        )
        .commit();
      const query = {
        ...filters,
        sort: sorts?.sort,
        includeMaskedPhone: fields.includes(ExportField.PHONE_MASKED),
        page: 1,
        pageSize: 50,
      } as SummaryRangeDto;
      let count = 0;
      let total = 0;
      let cursor: string | undefined;
      const useMemberCursor = row.exportType === 'MEMBER' && !sorts?.sort;
      const useRecordCursor = row.exportType === 'RECORD';
      if (useMemberCursor)
        total = await this.db.activityMember.count({
          where: {
            activityId: row.scopeId,
            status: { not: 'PENDING' },
            ...(filters.memberId ? { userId: filters.memberId } : {}),
          },
        });
      if (useRecordCursor)
        total = await this.source.count(
          row.creatorId,
          row.scopeId,
          filters,
          fields.includes(ExportField.PHONE_MASKED),
        );
      do {
        const current = await this.db.exportJob.findUnique({
          where: { id },
          select: { status: true },
        });
        if (current?.status !== 'PROCESSING') {
          await workbook.commit();
          committed = true;
          return;
        }
        const batch = useMemberCursor
          ? await this.summary.exportMemberBatch(row.creatorId, row.scopeId, query, cursor)
          : null;
        const records = useRecordCursor
          ? await this.source.batch(
              row.creatorId,
              row.scopeId,
              filters,
              fields.includes(ExportField.PHONE_MASKED),
              cursor,
            )
          : null;
        const result = batch
          ? { items: batch.items, total }
          : records
            ? { items: records.items, total }
            : row.exportType === 'GROUP_COMPLETION'
              ? await this.groupStats.query(
                  row.creatorId,
                  row.scopeId,
                  query as GroupCompletionStatsQueryDto,
                )
              : row.exportType === 'MEMBER'
                ? await this.summary.byMember(row.creatorId, row.scopeId, query, `worker-${id}`)
                : row.exportType === 'DATE'
                  ? await this.summary.byDate(row.creatorId, row.scopeId, query)
                  : await this.summary.byActivity(row.creatorId, row.scopeId, query);
        total = result.total;
        for (const item of result.items) {
          const values = fields.map((field) =>
            exportCell(exportValue(item as Record<string, unknown>, field)),
          );
          sheet.addRow(values).commit();
          count++;
          if (count > 1_048_575) throw new Error('EXPORT_ROW_LIMIT');
        }
        await this.db.exportJob.updateMany({
          where: { id, status: 'PROCESSING' },
          data: {
            progress: total ? Math.min(95, Math.floor((count / total) * 95)) : 95,
            rowCount: count,
          },
        });
        query.page++;
        if (batch) cursor = batch.nextCursor ?? undefined;
        if (records) cursor = records.nextCursor ?? undefined;
        if ((batch && !batch.nextCursor) || (records && !records.nextCursor)) break;
      } while (useMemberCursor || useRecordCursor ? true : count < total);
      await workbook.commit();
      committed = true;
      if (
        (await this.db.exportJob.findUnique({ where: { id }, select: { status: true } }))
          ?.status !== 'PROCESSING'
      )
        return;
      upload = await this.objects.begin(id);
      if (!upload) return;
      stopLease = this.objects.keepAlive(upload.id);
      objectKey = await this.storage.putExport(id, path, upload.id);
      if (objectKey !== upload.objectKey) throw new Error('EXPORT_OBJECT_KEY_MISMATCH');
      const objectId = upload.id;
      const changed = await this.db.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<Array<{ status: string }>>`
          SELECT status FROM export_jobs WHERE id = ${id}::uuid FOR UPDATE`;
        if (rows[0]?.status !== 'PROCESSING' || !(await this.objects.publish(tx, objectId)))
          return { count: 0 };
        const updated = await tx.exportJob.updateMany({
          where: { id, status: 'PROCESSING' },
          data: {
            status: 'SUCCEEDED',
            progress: 100,
            rowCount: count,
            objectKey,
            expiresAt: new Date(Date.now() + 24 * 60 * 60_000),
            finishedAt: new Date(),
          },
        });
        if (updated.count)
          await this.audit.write(
            {
              actorId: row.creatorId,
              action: 'EXPORT_SUCCEEDED',
              targetType: 'EXPORT_JOB',
              targetId: id,
              requestId: `export-worker-${id}`,
              metadata: { rowCount: count },
            },
            tx,
          );
        return updated;
      });
      if (!changed.count) {
        await stopLease();
        await this.objects.abandon(upload.id);
        const latest = await this.db.exportJob.findUnique({
          where: { id },
          select: { status: true },
        });
        if (latest?.status === 'PROCESSING') throw new Error('EXPORT_UPLOAD_LEASE_LOST');
      } else this.logger.log({ event: 'export_completed', id, rows: count });
    } catch (error) {
      if (workbook && !committed) await workbook.commit().catch(() => undefined);
      if (stopLease) await stopLease();
      if (upload) await this.objects.abandon(upload.id).catch(() => undefined);
      if (error instanceof AppException && error.getStatus() < 500) {
        await this.db.$transaction(async (tx) => {
          const updated = await tx.exportJob.updateMany({
            where: { id, status: 'PROCESSING' },
            data: { status: 'FAILED', errorCode: error.code, finishedAt: new Date() },
          });
          if (updated.count)
            await this.audit.write(
              {
                actorId: row.creatorId,
                action: 'EXPORT_FAILED',
                targetType: 'EXPORT_JOB',
                targetId: id,
                requestId: `export-worker-${id}`,
                metadata: { errorCode: error.code },
              },
              tx,
            );
        });
        return;
      }
      throw error;
    } finally {
      if (stopLease) await stopLease();
      await rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  @OnWorkerEvent('failed')
  async failed(job: Job<{ id?: string }> | undefined, error: Error) {
    if (!job?.data?.id) return;
    const state = await job.getState().catch(() => null);
    const exhausted = state === 'failed' || job.attemptsMade >= (job.opts.attempts ?? 1);
    if (exhausted)
      await this.db.$transaction(async (tx) => {
        const row = await tx.exportJob.findUnique({ where: { id: job.data.id } });
        if (!row) return;
        const updated = await tx.exportJob.updateMany({
          where: { id: row.id, status: 'PROCESSING' },
          data: { status: 'FAILED', errorCode: error.name.slice(0, 80), finishedAt: new Date() },
        });
        if (updated.count)
          await this.audit.write(
            {
              actorId: row.creatorId,
              action: 'EXPORT_FAILED',
              targetType: 'EXPORT_JOB',
              targetId: row.id,
              requestId: `export-worker-${row.id}`,
              metadata: { errorCode: error.name.slice(0, 80) },
            },
            tx,
          );
      });
    this.logger.error({
      event: exhausted ? 'export_dead_lettered' : 'export_retry',
      id: job.data.id,
      attemptsMade: job.attemptsMade,
      errorCode: error.name,
    });
  }
}
