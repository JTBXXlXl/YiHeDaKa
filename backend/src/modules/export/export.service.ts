import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { createHash } from 'node:crypto';
import { ExportStatus, Prisma } from '@prisma/client';
import type { Queue } from 'bullmq';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { EXPORT_QUEUE } from '../../infrastructure/queue/queue.constants';
import { StorageGateway } from '../file/storage.gateway';
import { SummaryField, SummarySort, type SummaryRangeDto } from '../statistics/summary.dto';
import { SummaryService } from '../statistics/summary.service';
import { GroupCompletionStatisticsService } from '../statistics/group-completion-statistics.service';
import {
  GroupCompletionStatsPeriod,
  GroupCompletionStatsQueryDto,
  GroupCompletionStatsScope,
} from '../statistics/group-completion-statistics.dto';
import { CreateExportDto, ExportField, ExportType } from './export.dto';

const missing = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '导出任务不存在', HttpStatus.NOT_FOUND);
const invalid = () =>
  new AppException(ErrorCode.VALIDATION_FAILED, '导出条件无效', HttpStatus.BAD_REQUEST);
const conflict = () =>
  new AppException(ErrorCode.CONFLICT, '幂等键与原请求不一致或任务状态冲突', HttpStatus.CONFLICT);
const memberFields = new Set(Object.values(SummaryField));
const dateFields = new Set([
  'DATE',
  'REQUIRED_MEMBERS',
  'COMPLETED_MEMBERS',
  'INCOMPLETE_MEMBERS',
  'SUBMISSION_COUNT',
  'ATTACHMENT_COUNT',
  'COMPLETION_RATE',
]);
const activityFields = new Set([
  'ACTIVITY_TITLE',
  'PARTICIPANT_COUNT',
  'REQUIRED_DAYS',
  'COMPLETED_DAYS',
  'COMPLETION_RATE',
  'SUBMISSION_COUNT',
  'ATTACHMENT_COUNT',
]);
const recordFields = new Set([
  'NICKNAME',
  'PHONE_MASKED',
  'DATE',
  'COMPLETED_STATUS',
  'SUBMITTED_AT',
  'TEXT_SUMMARY',
  'TITLE',
  'FILE_COUNT',
]);
const groupCompletionFields = new Set([
  'FROM',
  'TO',
  'MEMBER_COUNT',
  'REQUIRED_MEMBER_DAYS',
  'COMPLETED_MEMBER_DAYS',
  'COMPLETION_RATE',
  'VALID_SUBMISSION_COUNT',
  'ELIGIBLE_SUBMISSION_COUNT',
]);

@Injectable()
export class ExportService {
  private readonly groupStats: GroupCompletionStatisticsService;
  constructor(
    private readonly db: PrismaService,
    private readonly summary: SummaryService,
    private readonly storage: StorageGateway,
    private readonly audit: AuditService,
    @InjectQueue(EXPORT_QUEUE) private readonly queue: Queue,
  ) {
    this.groupStats = new GroupCompletionStatisticsService(db);
  }

  private present(row: {
    id: string;
    status: ExportStatus;
    progress: number;
    rowCount: number | null;
    expiresAt: Date | null;
    errorCode: string | null;
    createdAt: Date;
    finishedAt: Date | null;
  }) {
    return {
      id: row.id,
      status: row.status,
      progress: row.progress,
      rowCount: row.rowCount,
      expiresAt: row.expiresAt,
      errorCode: row.errorCode,
      createdAt: row.createdAt,
      finishedAt: row.finishedAt,
    };
  }
  async assertAccess(
    actorId: string,
    input: {
      scopeId: string;
      scopeType: string;
      exportType: string;
      filters: unknown;
      fields: unknown;
      sorts: unknown;
    },
    requestId: string,
  ): Promise<void> {
    const filters = input.filters as {
      from: string;
      to: string;
      memberId?: string;
      incompleteOnly?: boolean;
      categoryId?: string;
      scopeType?: GroupCompletionStatsScope;
      scopeId?: string;
      periodType?: GroupCompletionStatsPeriod;
    };
    const fields = input.fields as ExportField[];
    const query = {
      ...filters,
      page: 1,
      pageSize: 1,
      sort: (input.sorts as { sort?: SummarySort } | null)?.sort,
      includeMaskedPhone: fields.includes(ExportField.PHONE_MASKED),
    } as SummaryRangeDto;
    if (input.exportType === 'GROUP_COMPLETION')
      await this.groupStats.query(actorId, input.scopeId, {
        ...filters,
        page: 1,
        pageSize: 1,
      } as GroupCompletionStatsQueryDto);
    else if (input.exportType === 'RECORD')
      await this.summary.assertActivityExportAccess(
        actorId,
        input.scopeId,
        filters.from,
        filters.to,
        fields.includes(ExportField.PHONE_MASKED),
        requestId,
      );
    else if (input.exportType === 'MEMBER')
      await this.summary.byMember(actorId, input.scopeId, query, requestId);
    else if (input.exportType === 'DATE') await this.summary.byDate(actorId, input.scopeId, query);
    else await this.summary.byActivity(actorId, input.scopeId, query);
  }
  async create(
    actorId: string,
    input: CreateExportDto,
    key: string | undefined,
    requestId: string,
  ) {
    if (!key || !/^[A-Za-z0-9._:-]{8,80}$/.test(key)) throw invalid();
    if (new Set(input.fields).size !== input.fields.length) throw invalid();
    const groupScope =
      input.exportType === ExportType.ACTIVITY || input.exportType === ExportType.GROUP_COMPLETION;
    if (groupScope ? !input.groupId || !!input.activityId : !input.activityId || !!input.groupId)
      throw invalid();
    if (input.exportType === ExportType.RECORD && (input.sort || input.incompleteOnly))
      throw invalid();
    if (input.exportType === ExportType.GROUP_COMPLETION) {
      if (!input.scopeType || !input.periodType || input.sort || input.incompleteOnly)
        throw invalid();
      if (input.scopeType === GroupCompletionStatsScope.GROUP ? !!input.scopeId : !input.scopeId)
        throw invalid();
    } else if (input.scopeType || input.scopeId || input.periodType || input.categoryId)
      throw invalid();
    const scopeId = groupScope ? input.groupId! : input.activityId!;
    const scopeType = groupScope ? 'GROUP' : 'ACTIVITY';
    const allowed =
      input.exportType === ExportType.MEMBER
        ? memberFields
        : input.exportType === ExportType.DATE
          ? dateFields
          : input.exportType === ExportType.ACTIVITY
            ? activityFields
            : input.exportType === ExportType.GROUP_COMPLETION
              ? groupCompletionFields
              : recordFields;
    if (input.fields.some((field) => !allowed.has(field))) throw invalid();
    if (input.fields.includes(ExportField.PHONE_MASKED) && input.sensitiveConfirmed !== true)
      throw new AppException(ErrorCode.FORBIDDEN, '需二次确认敏感字段', HttpStatus.FORBIDDEN);
    const filters = {
      from: input.from,
      to: input.to,
      ...(input.memberId ? { memberId: input.memberId } : {}),
      ...(input.incompleteOnly ? { incompleteOnly: true } : {}),
      ...(input.exportType === ExportType.GROUP_COMPLETION
        ? {
            scopeType: input.scopeType,
            periodType: input.periodType,
            ...(input.scopeId ? { scopeId: input.scopeId } : {}),
            ...(input.categoryId ? { categoryId: input.categoryId } : {}),
          }
        : {}),
    };
    const sorts = input.sort ? { sort: input.sort } : null;
    const canonical = JSON.stringify({
      scopeType,
      scopeId,
      exportType: input.exportType,
      fields: input.fields,
      filters,
      sorts,
    });
    const requestHash = createHash('sha256').update(canonical).digest('hex');
    const existing = await this.db.exportJob.findUnique({
      where: { creatorId_idempotencyKey: { creatorId: actorId, idempotencyKey: key } },
    });
    if (existing) {
      if (existing.requestHash !== requestHash) throw conflict();
      return this.present(existing);
    }
    await this.assertAccess(
      actorId,
      {
        scopeId,
        scopeType,
        exportType: input.exportType,
        filters,
        fields: input.fields,
        sorts,
      },
      requestId,
    );
    const row = await this.db
      .$transaction(async (tx) => {
        const job = await tx.exportJob.create({
          data: {
            creatorId: actorId,
            scopeType,
            scopeId,
            exportType: input.exportType,
            fields: input.fields,
            filters,
            sorts: sorts ?? Prisma.JsonNull,
            maskingPolicy: input.fields.includes(ExportField.PHONE_MASKED)
              ? 'MASKED_PHONE'
              : 'NONE',
            idempotencyKey: key,
            requestHash,
          },
        });
        await this.audit.write(
          {
            actorId,
            action: 'EXPORT_CREATED',
            targetType: 'EXPORT_JOB',
            targetId: job.id,
            requestId,
            metadata: {
              scopeId,
              exportType: input.exportType,
              fields: input.fields,
            },
          },
          tx,
        );
        return job;
      })
      .catch(async (error: unknown) => {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          const same = await this.db.exportJob.findUnique({
            where: { creatorId_idempotencyKey: { creatorId: actorId, idempotencyKey: key } },
          });
          if (same?.requestHash === requestHash) return same;
          throw conflict();
        }
        throw error;
      });
    await this.enqueue(row.id).catch(() => undefined); // DB row remains PENDING; scheduler re-enqueues.
    return this.present(row);
  }
  async enqueue(id: string) {
    await this.queue.add(
      'export',
      { id },
      {
        jobId: id,
        attempts: 5,
        backoff: { type: 'exponential', delay: 30_000 },
        removeOnComplete: 1000,
        removeOnFail: 1000,
      },
    );
  }
  async queueState(id: string): Promise<string | null> {
    const job = await this.queue.getJob(id);
    return job ? job.getState() : null;
  }
  async list(actorId: string, page: number, pageSize: number) {
    const [total, rows] = await this.db.$transaction([
      this.db.exportJob.count({ where: { creatorId: actorId } }),
      this.db.exportJob.findMany({
        where: { creatorId: actorId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { total, page, pageSize, items: rows.map((row) => this.present(row)) };
  }
  async listPlatform(page: number, pageSize: number) {
    const [total, rows] = await this.db.$transaction([
      this.db.exportJob.count(),
      this.db.exportJob.findMany({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { total, page, pageSize, items: rows.map((row) => this.present(row)) };
  }
  async get(actorId: string, id: string) {
    const row = await this.db.exportJob.findFirst({ where: { id, creatorId: actorId } });
    if (!row) throw missing();
    return this.present(row);
  }
  async getPlatform(id: string) {
    const row = await this.db.exportJob.findUnique({ where: { id } });
    if (!row) throw missing();
    return this.present(row);
  }
  async cancel(actorId: string, id: string, requestId: string) {
    const row = await this.db.exportJob.findFirst({ where: { id, creatorId: actorId } });
    if (!row) throw missing();
    if (row.status === 'CANCELLED') return this.present(row);
    if (!['PENDING', 'PROCESSING'].includes(row.status)) throw conflict();
    await this.db.$transaction(async (tx) => {
      const changed = await tx.exportJob.updateMany({
        where: { id, creatorId: actorId, status: row.status },
        data: { status: 'CANCELLED', finishedAt: new Date() },
      });
      if (!changed.count) throw conflict();
      await this.audit.write(
        {
          actorId,
          action: 'EXPORT_CANCELLED',
          targetType: 'EXPORT_JOB',
          targetId: id,
          requestId,
        },
        tx,
      );
    });
    return this.get(actorId, id);
  }
  async download(actorId: string, id: string, requestId: string) {
    const row = await this.db.exportJob.findFirst({ where: { id, creatorId: actorId } });
    if (!row) throw missing();
    if (
      row.status !== 'SUCCEEDED' ||
      !row.objectKey ||
      !row.expiresAt ||
      row.expiresAt <= new Date()
    )
      throw conflict();
    await this.assertAccess(actorId, row, requestId);
    const result = this.storage.accessUrl(
      row.objectKey,
      row.id,
      'DOWNLOAD',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      row.expiresAt,
    );
    await this.audit.write({
      actorId,
      action: 'EXPORT_DOWNLOADED',
      targetType: 'EXPORT_JOB',
      targetId: id,
      requestId,
      metadata: { fields: row.fields, rowCount: row.rowCount },
    });
    return result;
  }
}
