import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';
import type { ConfigService } from '@nestjs/config';
import { Queue, Worker, type Job } from 'bullmq';
import ExcelJS from 'exceljs';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { StorageGateway } from '../src/modules/file/storage.gateway';
import { SummaryService } from '../src/modules/statistics/summary.service';
import { GroupCompletionStatisticsService } from '../src/modules/statistics/group-completion-statistics.service';
import {
  GroupCompletionStatsPeriod,
  GroupCompletionStatsScope,
} from '../src/modules/statistics/group-completion-statistics.dto';
import { ExportField, ExportType, exportFieldHeader } from '../src/modules/export/export.dto';
import { ExportService } from '../src/modules/export/export.service';
import { ExportWorker, exportCell, exportMaskedPhone } from '../src/modules/export/export.worker';
import { ExportSourceService } from '../src/modules/export/export-source.service';
import type { EnvironmentVariables } from '../src/config/environment';
import { EXPORT_QUEUE } from '../src/infrastructure/queue/queue.constants';

describe('M5-BE-06 export task and private XLSX', () => {
  const db = new PrismaClient();
  const ownerId = randomUUID();
  const outsiderId = randomUUID();
  const activityId = randomUUID();
  const completionGroupId = randomUUID();
  const completionTaskId = randomUUID();
  const root = `storage-export-test-${randomUUID()}`;
  const config = {
    get: (key: string) => (key === 'COS_MODE' ? 'local' : key === 'LOCAL_STORAGE_ROOT' ? root : ''),
  } as ConfigService<EnvironmentVariables, true>;
  const storage = new StorageGateway(config);
  const audit = new AuditService(db as unknown as PrismaService);
  const summary = new SummaryService(db as unknown as PrismaService, audit);
  const enqueue = jest.fn().mockResolvedValue({});
  const queue = { add: enqueue } as unknown as Queue;
  const service = new ExportService(db as unknown as PrismaService, summary, storage, audit, queue);
  const source = new ExportSourceService(db as unknown as PrismaService, summary);
  const worker = new ExportWorker(
    db as unknown as PrismaService,
    summary,
    storage,
    service,
    audit,
    source,
  );
  const input = {
    activityId,
    exportType: ExportType.MEMBER,
    from: '2026-11-15',
    to: '2026-11-15',
    fields: [ExportField.NICKNAME, ExportField.COMPLETED_DAYS],
  };
  beforeAll(async () => {
    await db.$connect();
    await db.user.createMany({
      data: [ownerId, outsiderId].map((id) => ({
        id,
        openid: `export-${id}`,
        nickname: id === ownerId ? '=HYPERLINK("x")' : 'outsider',
      })),
    });
    await db.activity.create({
      data: {
        id: activityId,
        ownerId,
        type: 'CHECKIN',
        title: '导出测试',
        status: 'PUBLISHED',
        startAt: new Date('2026-11-14T00:00:00Z'),
        timezone: 'Asia/Shanghai',
        rule: { create: { frequencyType: 'DAILY', contentRule: {} } },
        members: {
          create: {
            userId: ownerId,
            role: 'OWNER',
            status: 'ACTIVE',
            joinedAt: new Date('2026-11-14T00:00:00Z'),
          },
        },
      },
    });
  });
  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { actorId: ownerId } });
    await db.exportJob.deleteMany({ where: { creatorId: ownerId } });
    await db.$executeRaw`DELETE FROM completion_leaderboard_daily WHERE scope_id IN (${completionGroupId}::uuid,${completionTaskId}::uuid)`;
    await db.$executeRaw`DELETE FROM completion_facts WHERE scope_id IN (${completionGroupId}::uuid,${completionTaskId}::uuid)`;
    await db.activityRule.deleteMany({ where: { activityId: completionTaskId } });
    await db.activity.deleteMany({ where: { id: completionTaskId } });
    await db.groupMember.deleteMany({ where: { groupId: completionGroupId } });
    await db.group.deleteMany({ where: { id: completionGroupId } });
    await db.activityMember.deleteMany({ where: { activityId } });
    await db.activityRule.deleteMany({ where: { activityId } });
    await db.activity.delete({ where: { id: activityId } });
    await db.user.deleteMany({ where: { id: { in: [ownerId, outsiderId] } } });
    await db.$disconnect();
    await rm(resolve(root), { recursive: true, force: true });
  });
  it('escapes spreadsheet formula cells', () => {
    expect(exportCell('=SUM(1,2)')).toBe("'=SUM(1,2)");
    expect(exportCell(' @cmd')).toBe("' @cmd");
    expect(exportCell(0)).toBe(0);
    expect(exportMaskedPhone('+86 138****8000')).toBe('138****8000');
    expect(exportMaskedPhone('138****8000')).toBe('138****8000');
    expect(exportMaskedPhone(null)).toBe('');
    expect(exportFieldHeader(ExportField.NICKNAME)).toBe('昵称');
    expect(exportFieldHeader(ExportField.DATE, ExportType.DATE)).toBe('日期');
    expect(exportFieldHeader(ExportField.DATE, ExportType.RECORD)).toBe('业务日期');
    expect(exportFieldHeader(ExportField.COMPLETED_DAYS, ExportType.MEMBER)).toBe('完成天数');
    expect(exportFieldHeader(ExportField.COMPLETED_DAYS, ExportType.ACTIVITY)).toBe('完成日');
  });
  it('enforces owner and sensitive confirmation, and deduplicates create', async () => {
    await expect(
      service.create(ownerId, { ...input, groupId: randomUUID() }, 'export-key-00', 'export-test'),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      service.create(
        ownerId,
        { ...input, activityId: undefined, exportType: ExportType.ACTIVITY },
        'export-key-00',
        'export-test',
      ),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      service.create(outsiderId, input, 'export-key-01', 'export-test'),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      service.create(
        ownerId,
        { ...input, fields: [ExportField.PHONE_MASKED] },
        'export-key-02',
        'export-test',
      ),
    ).rejects.toMatchObject({ status: 403 });
    const first = await service.create(ownerId, input, 'export-key-01', 'export-test');
    const repeated = await service.create(ownerId, input, 'export-key-01', 'export-test');
    expect(repeated.id).toBe(first.id);
    await expect(
      service.create(ownerId, { ...input, to: '2026-11-16' }, 'export-key-01', 'export-test'),
    ).rejects.toMatchObject({ status: 409 });
    expect(enqueue).toHaveBeenCalledTimes(1);
  });
  it('writes a private XLSX, audits download, and rejects expired access', async () => {
    const row = await db.exportJob.findFirstOrThrow({ where: { creatorId: ownerId } });
    await worker.process({ name: 'export', data: { id: row.id } } as Job<{ id: string }>);
    const done = await db.exportJob.findUniqueOrThrow({ where: { id: row.id } });
    expect(done).toMatchObject({ status: 'SUCCEEDED', rowCount: 1, progress: 100 });
    expect(done.objectKey).toMatch(new RegExp(`^exports/${row.id}/[0-9a-f-]{36}\\.xlsx$`));
    const access = await service.download(ownerId, row.id, 'export-download');
    const token = new URL(access.url, 'http://local').searchParams.get('token')!;
    const file = await storage.readLocalStream(row.id, token);
    expect(file).not.toBeNull();
    const chunks: Buffer[] = [];
    for await (const chunk of file!.stream) chunks.push(chunk as Buffer);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.concat(chunks) as never);
    expect(workbook.worksheets[0].getRow(2).getCell(1).text).toBe('\'=HYPERLINK("x")');
    expect(
      await db.auditLog.count({ where: { targetId: row.id, action: 'EXPORT_DOWNLOADED' } }),
    ).toBe(1);
    await db.exportJob.update({
      where: { id: row.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await expect(service.download(ownerId, row.id, 'export-download')).rejects.toMatchObject({
      status: 409,
    });
    await expect(service.download(outsiderId, row.id, 'export-download')).rejects.toMatchObject({
      status: 404,
    });
  });
  it('cancels a queued job without generating a file', async () => {
    const created = await service.create(
      ownerId,
      { ...input, from: '2026-11-14' },
      'export-key-03',
      'export-cancel',
    );
    const cancelled = await service.cancel(ownerId, created.id, 'export-cancel');
    expect(cancelled.status).toBe('CANCELLED');
    expect((await service.cancel(ownerId, created.id, 'export-cancel')).status).toBe('CANCELLED');
    await worker.process({ name: 'export', data: { id: created.id } } as Job<{ id: string }>);
    expect(
      (await db.exportJob.findUniqueOrThrow({ where: { id: created.id } })).objectKey,
    ).toBeNull();
  });
  it('exports date rows with the same summary totals', async () => {
    const created = await service.create(
      ownerId,
      {
        activityId,
        exportType: ExportType.DATE,
        from: '2026-11-15',
        to: '2026-11-15',
        fields: [ExportField.DATE, ExportField.REQUIRED_MEMBERS, ExportField.COMPLETED_MEMBERS],
      },
      'export-key-06',
      'export-date',
    );
    await worker.process({ name: 'export', data: { id: created.id } } as Job<{ id: string }>);
    const done = await db.exportJob.findUniqueOrThrow({ where: { id: created.id } });
    expect(done).toMatchObject({ status: 'SUCCEEDED', rowCount: 1 });
    const access = await service.download(ownerId, created.id, 'export-date');
    const token = new URL(access.url, 'http://local').searchParams.get('token')!;
    const file = await storage.readLocalStream(created.id, token);
    const chunks: Buffer[] = [];
    for await (const chunk of file!.stream) chunks.push(chunk as Buffer);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.concat(chunks) as never);
    expect((workbook.worksheets[0].getRow(1).values as unknown[]).slice(1)).toEqual([
      '日期',
      '应完成人数',
      '已完成人数',
    ]);
    expect((workbook.worksheets[0].getRow(2).values as unknown[]).slice(1)).toEqual([
      '2026-11-15',
      1,
      0,
    ]);
  });
  it('exports only masked phone after separate confirmation and audit', async () => {
    await db.userPhoneBinding.create({
      data: {
        userId: ownerId,
        countryCode: '86',
        phoneCiphertext: 'encrypted-fixture',
        phoneHash: 'd'.repeat(64),
        phoneMasked: '+86 138****1234',
        source: 'WECHAT_DYNAMIC_CODE',
      },
    });
    try {
      const created = await service.create(
        ownerId,
        { ...input, fields: [ExportField.PHONE_MASKED], sensitiveConfirmed: true },
        'export-key-10',
        'export-sensitive',
      );
      await worker.process({ name: 'export', data: { id: created.id } } as Job<{ id: string }>);
      const access = await service.download(ownerId, created.id, 'export-sensitive');
      const token = new URL(access.url, 'http://local').searchParams.get('token')!;
      const file = await storage.readLocalStream(created.id, token);
      const chunks: Buffer[] = [];
      for await (const chunk of file!.stream) chunks.push(chunk as Buffer);
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(Buffer.concat(chunks) as never);
      expect(workbook.worksheets[0].getRow(2).getCell(1).text).toBe('138****1234');
      expect(
        await db.auditLog.count({
          where: { targetId: activityId, action: 'SUMMARY_MASKED_PHONE_READ' },
        }),
      ).toBeGreaterThanOrEqual(1);
    } finally {
      await db.userPhoneBinding.deleteMany({ where: { userId: ownerId } });
    }
  });
  it('exports current record version as a bounded text summary', async () => {
    const submissionId = randomUUID();
    await db.checkinSubmission.create({
      data: {
        id: submissionId,
        activityId,
        userId: ownerId,
        targetDate: new Date('2026-11-15T00:00:00.000Z'),
        submittedAt: new Date('2026-11-15T01:00:00.000Z'),
        idempotencyKey: `export-record-${submissionId}`,
        requestHash: 'b'.repeat(64),
        versions: {
          create: {
            versionNo: 1,
            title: '导出标题',
            contentText: '=unsafe formula',
            changeType: 'CREATE',
            createdBy: ownerId,
          },
        },
      },
    });
    try {
      const created = await service.create(
        ownerId,
        {
          activityId,
          exportType: ExportType.RECORD,
          from: '2026-11-15',
          to: '2026-11-15',
          fields: [
            ExportField.DATE,
            ExportField.TITLE,
            ExportField.TEXT_SUMMARY,
            ExportField.FILE_COUNT,
            ExportField.COMPLETED_STATUS,
          ],
        },
        'export-key-08',
        'export-record',
      );
      await worker.process({ name: 'export', data: { id: created.id } } as Job<{ id: string }>);
      const done = await db.exportJob.findUniqueOrThrow({ where: { id: created.id } });
      expect(done).toMatchObject({ status: 'SUCCEEDED', rowCount: 1 });
      const access = await service.download(ownerId, created.id, 'export-record');
      const token = new URL(access.url, 'http://local').searchParams.get('token')!;
      const file = await storage.readLocalStream(created.id, token);
      const chunks: Buffer[] = [];
      for await (const chunk of file!.stream) chunks.push(chunk as Buffer);
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(Buffer.concat(chunks) as never);
      expect((workbook.worksheets[0].getRow(2).values as unknown[]).slice(1)).toEqual([
        '2026-11-15',
        '导出标题',
        "'=unsafe formula",
        0,
        'COMPLETED',
      ]);
    } finally {
      await db.checkinSubmissionVersion.deleteMany({ where: { submissionId } });
      await db.checkinSubmission.delete({ where: { id: submissionId } });
    }
  });
  it('exports group activities with group admin authorization', async () => {
    const groupId = randomUUID();
    const groupedActivityId = randomUUID();
    await db.group.create({
      data: {
        id: groupId,
        ownerId,
        name: '导出群组',
        members: { create: { userId: ownerId, role: 'OWNER', status: 'ACTIVE' } },
      },
    });
    await db.activity.create({
      data: {
        id: groupedActivityId,
        groupId,
        ownerId,
        type: 'CHECKIN',
        title: '群活动',
        status: 'PUBLISHED',
        startAt: new Date('2026-11-14T00:00:00Z'),
        timezone: 'Asia/Shanghai',
        rule: { create: { frequencyType: 'DAILY', contentRule: {} } },
        members: {
          create: {
            userId: ownerId,
            role: 'OWNER',
            status: 'ACTIVE',
            joinedAt: new Date('2026-11-14T00:00:00Z'),
          },
        },
      },
    });
    try {
      const input = {
        groupId,
        exportType: ExportType.ACTIVITY,
        from: '2026-11-15',
        to: '2026-11-15',
        fields: [ExportField.ACTIVITY_TITLE, ExportField.PARTICIPANT_COUNT],
      };
      await expect(
        service.create(outsiderId, input, 'export-key-09', 'export-group'),
      ).rejects.toMatchObject({ status: 404 });
      const created = await service.create(ownerId, input, 'export-key-09', 'export-group');
      await worker.process({ name: 'export', data: { id: created.id } } as Job<{ id: string }>);
      expect((await db.exportJob.findUniqueOrThrow({ where: { id: created.id } })).rowCount).toBe(
        1,
      );
      expect((await service.download(ownerId, created.id, 'export-group')).url).toContain(
        'export-jobs/local',
      );
    } finally {
      await db.activityMember.deleteMany({ where: { activityId: groupedActivityId } });
      await db.activityRule.deleteMany({ where: { activityId: groupedActivityId } });
      await db.activity.delete({ where: { id: groupedActivityId } });
      await db.groupMember.deleteMany({ where: { groupId } });
      await db.group.delete({ where: { id: groupId } });
    }
  });
  it('pages record exports by stable ID without repeating rows', async () => {
    const ids = Array.from({ length: 52 }, () => randomUUID());
    await db.checkinSubmission.createMany({
      data: ids.map((id) => ({
        id,
        activityId,
        userId: ownerId,
        targetDate: new Date('2026-11-15T00:00:00.000Z'),
        submittedAt: new Date('2026-11-15T01:00:00.000Z'),
        idempotencyKey: `export-batch-${id}`,
        requestHash: 'c'.repeat(64),
      })),
    });
    try {
      const filters = { from: '2026-11-15', to: '2026-11-15' };
      expect(await source.count(ownerId, activityId, filters, false)).toBe(52);
      const first = await source.batch(ownerId, activityId, filters, false);
      const second = await source.batch(ownerId, activityId, filters, false, first.nextCursor!);
      expect(first.items).toHaveLength(50);
      expect(second.items).toHaveLength(2);
      expect(second.nextCursor).toBeNull();
    } finally {
      await db.checkinSubmission.deleteMany({ where: { id: { in: ids } } });
    }
  });
  it('retries transient storage failure without duplicating the task', async () => {
    const created = await service.create(
      ownerId,
      { ...input, to: '2026-11-14', from: '2026-11-14' },
      'export-key-04',
      'export-retry',
    );
    const put = jest
      .spyOn(storage, 'putExport')
      .mockRejectedValueOnce(new Error('storage timeout'));
    await expect(
      worker.process({ name: 'export', data: { id: created.id } } as Job<{ id: string }>),
    ).rejects.toThrow('storage timeout');
    expect((await db.exportJob.findUniqueOrThrow({ where: { id: created.id } })).status).toBe(
      'PROCESSING',
    );
    put.mockRestore();
    await worker.process({ name: 'export', data: { id: created.id } } as Job<{ id: string }>);
    expect((await db.exportJob.findUniqueOrThrow({ where: { id: created.id } })).status).toBe(
      'SUCCEEDED',
    );
    expect(
      await db.exportJob.count({ where: { creatorId: ownerId, idempotencyKey: 'export-key-04' } }),
    ).toBe(1);
  });
  it('records exhausted retries as audited failed task', async () => {
    const created = await service.create(
      ownerId,
      { ...input, to: '2026-11-14', from: '2026-11-14' },
      'export-key-07',
      'export-failure',
    );
    await db.exportJob.update({ where: { id: created.id }, data: { status: 'PROCESSING' } });
    const failedJob = {
      data: { id: created.id },
      attemptsMade: 5,
      opts: { attempts: 5 },
      getState: () => Promise.resolve('failed'),
    } as Job<{ id: string }>;
    await worker.failed(failedJob, new Error('storage unavailable'));
    expect((await db.exportJob.findUniqueOrThrow({ where: { id: created.id } })).status).toBe(
      'FAILED',
    );
    expect(
      await db.auditLog.count({ where: { targetId: created.id, action: 'EXPORT_FAILED' } }),
    ).toBe(1);
  });
  it('reads member exports in bounded database batches', async () => {
    const memberIds = Array.from({ length: 52 }, () => randomUUID());
    await db.user.createMany({
      data: memberIds.map((id) => ({ id, openid: `export-batch-${id}`, nickname: '成员' })),
    });
    await db.activityMember.createMany({
      data: memberIds.map((userId) => ({
        activityId,
        userId,
        role: 'PARTICIPANT',
        status: 'ACTIVE',
        joinedAt: new Date('2026-11-14T00:00:00Z'),
      })),
    });
    try {
      const query = { from: '2026-11-15', to: '2026-11-15', page: 1, pageSize: 50 };
      const first = await summary.exportMemberBatch(ownerId, activityId, query);
      expect(first.items).toHaveLength(50);
      expect(first.nextCursor).toBeTruthy();
      const second = await summary.exportMemberBatch(ownerId, activityId, query, first.nextCursor!);
      expect(second.items).toHaveLength(3);
      expect(second.nextCursor).toBeNull();
      expect(new Set([...first.items, ...second.items].map((item) => item.userId)).size).toBe(53);
    } finally {
      await db.activityMember.deleteMany({ where: { activityId, userId: { in: memberIds } } });
      await db.user.deleteMany({ where: { id: { in: memberIds } } });
    }
  });
  it('delivers an export through real Redis/BullMQ after database commit', async () => {
    const prefix = `easyhe-export-test-${randomUUID()}`;
    const connection = {
      host: process.env.REDIS_HOST ?? 'localhost',
      port: Number(process.env.REDIS_PORT ?? 56380),
      maxRetriesPerRequest: null,
    };
    const liveQueue = new Queue(EXPORT_QUEUE, { prefix, connection });
    const liveService = new ExportService(
      db as unknown as PrismaService,
      summary,
      storage,
      audit,
      liveQueue,
    );
    const processor = new ExportWorker(
      db as unknown as PrismaService,
      summary,
      storage,
      liveService,
      audit,
      source,
    );
    const liveWorker = new Worker<{ id?: string }>(EXPORT_QUEUE, (job) => processor.process(job), {
      prefix,
      connection,
      concurrency: 1,
    });
    try {
      await liveWorker.waitUntilReady();
      const created = await liveService.create(ownerId, input, 'export-key-05', 'export-queue');
      let status = 'PENDING';
      for (let attempt = 0; attempt < 60 && status !== 'SUCCEEDED'; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        status = (await db.exportJob.findUniqueOrThrow({ where: { id: created.id } })).status;
        if (status === 'FAILED') throw new Error('export failed in BullMQ');
      }
      expect(status).toBe('SUCCEEDED');
    } finally {
      await liveWorker.close();
      await liveQueue.obliterate({ force: true });
      await liveQueue.close();
    }
  });

  it('uses the same group completion numbers in API and asynchronous XLSX', async () => {
    await db.group.create({
      data: {
        id: completionGroupId,
        ownerId,
        name: '导出完成统计圈',
        members: { create: { userId: ownerId, role: 'OWNER' } },
      },
    });
    await db.activity.create({
      data: {
        id: completionTaskId,
        ownerId,
        groupId: completionGroupId,
        type: 'CHECKIN',
        title: '导出完成任务',
        status: 'PUBLISHED',
        startAt: new Date('2026-11-14T00:00:00Z'),
        timezone: 'Asia/Shanghai',
        rule: { create: { frequencyType: 'DAILY', contentRule: {} } },
      },
    });
    await db.$executeRaw`INSERT INTO completion_facts
      (scope_type,scope_id,user_id,business_date,metric_version,required,completed,
       leaderboard_eligible,streak_eligible,valid_submission_count,leaderboard_submission_count,updated_at)
      VALUES ('TASK',${completionTaskId}::uuid,${ownerId}::uuid,'2026-11-15'::date,2,true,true,true,true,3,2,CURRENT_TIMESTAMP)`;
    await db.$executeRaw`INSERT INTO completion_leaderboard_daily
      (scope_type,scope_id,user_id,business_date,metric_version,required,completed,
       leaderboard_eligible,streak_eligible,leaderboard_submission_count,source_updated_at)
      VALUES ('GROUP',${completionGroupId}::uuid,${ownerId}::uuid,'2026-11-15'::date,2,false,false,false,false,2,CURRENT_TIMESTAMP)`;
    const statistics = new GroupCompletionStatisticsService(db as unknown as PrismaService);
    const query = {
      scopeType: GroupCompletionStatsScope.GROUP,
      periodType: GroupCompletionStatsPeriod.DAY,
      from: '2026-11-15',
      to: '2026-11-15',
      page: 1,
      pageSize: 50,
    };
    const api = await statistics.query(ownerId, completionGroupId, query);
    expect(api.totals).toMatchObject({
      validSubmissionCount: 3,
      eligibleSubmissionCount: 2,
      requiredMemberDays: null,
      completedMemberDays: null,
    });
    await expect(statistics.query(outsiderId, completionGroupId, query)).rejects.toMatchObject({
      status: 404,
    });
    const job = await service.create(
      ownerId,
      {
        groupId: completionGroupId,
        exportType: ExportType.GROUP_COMPLETION,
        scopeType: GroupCompletionStatsScope.GROUP,
        periodType: GroupCompletionStatsPeriod.DAY,
        from: '2026-11-15',
        to: '2026-11-15',
        fields: [
          ExportField.FROM,
          ExportField.VALID_SUBMISSION_COUNT,
          ExportField.ELIGIBLE_SUBMISSION_COUNT,
        ],
      },
      'group-completion-export-01',
      'group-completion-test',
    );
    await worker.process({ name: 'export', data: { id: job.id } } as Job<{ id: string }>);
    const access = await service.download(ownerId, job.id, 'group-completion-download');
    const token = new URL(access.url, 'http://local').searchParams.get('token')!;
    const file = await storage.readLocalStream(job.id, token);
    const chunks: Buffer[] = [];
    for await (const chunk of file!.stream) chunks.push(chunk as Buffer);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.concat(chunks) as never);
    expect((workbook.worksheets[0].getRow(2).values as unknown[]).slice(1)).toEqual([
      '2026-11-15',
      api.items[0].validSubmissionCount,
      api.items[0].eligibleSubmissionCount,
    ]);
  });
});
