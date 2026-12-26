import 'dotenv/config';
import { allowContentSafety } from './content-safety.stub';
import { randomUUID } from 'node:crypto';
import { ActivityStatus, ActivityType, PrismaClient } from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { CheckinService } from '../src/modules/checkin/checkin.service';
import { activityBusinessDay } from '../src/modules/makeup/makeup-date.policy';
import { FileService } from '../src/modules/file/file.service';
import { StorageGateway } from '../src/modules/file/storage.gateway';
import { UploadPolicy } from '../src/modules/file/upload.policy';

describe('M4-BE-01/02 checkin transaction against PostgreSQL', () => {
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const audit = new AuditService(client);
  const outbox = new OutboxService(client);
  const files = {
    assertBindable: jest.fn().mockResolvedValue(undefined),
  } as unknown as FileService;
  const service = new CheckinService(client, files, audit, outbox, allowContentSafety);
  const createCheckin = (...args: Parameters<CheckinService['create']>) =>
    service.create(
      { ...args[0], title: args[0].title ?? '测试打卡' },
      args[1],
      args[2],
      args[3],
      args[4],
    );
  const ownerId = randomUUID();
  const otherId = randomUUID();
  const activityId = randomUUID();
  const uploadSessionIds: string[] = [];
  const currentStatDate = () =>
    new Date(`${activityBusinessDay(new Date(), 'Asia/Shanghai')}T00:00:00.000Z`);

  beforeAll(async () => {
    await db.$connect();
    await db.user.create({ data: { id: ownerId, openid: `checkin-${ownerId}` } });
    await db.user.create({ data: { id: otherId, openid: `checkin-${otherId}` } });
    await db.activity.create({
      data: {
        id: activityId,
        ownerId,
        type: ActivityType.CHECKIN,
        title: '每日记录',
        startAt: new Date(Date.now() - 86_400_000),
        status: ActivityStatus.PUBLISHED,
        rule: {
          create: {
            frequencyType: 'DAILY',
            dailySubmissionLimit: 10,
            contentRule: {
              text: { enabled: true, required: false, maxLength: 5000 },
              image: { enabled: false, required: false, maxCount: 9 },
              file: { enabled: false, required: false, maxCount: 5 },
              location: { enabled: true, required: false, maxCount: 1 },
              minimumContentTypes: 1,
            },
          },
        },
        members: { create: { userId: ownerId, role: 'OWNER', status: 'ACTIVE' } },
      },
    });
  });
  afterAll(async () => {
    const submissions = await db.checkinSubmission.findMany({
      where: { activityId },
      select: { id: true, versions: { select: { id: true } } },
    });
    const versionIds = submissions.flatMap((item) => item.versions.map((version) => version.id));
    await db.submissionLocation.deleteMany({ where: { submissionVersionId: { in: versionIds } } });
    await db.submissionFile.deleteMany({ where: { submissionVersionId: { in: versionIds } } });
    await db.file.deleteMany({ where: { uploadSessionId: { in: uploadSessionIds } } });
    await db.uploadSession.deleteMany({ where: { id: { in: uploadSessionIds } } });
    await db.checkinSubmissionVersion.deleteMany({ where: { id: { in: versionIds } } });
    await db.checkinSubmission.deleteMany({ where: { activityId } });
    // Live worker may consume Outbox and write aggregate projections during the suite.
    await db.userActivityDailyStat.deleteMany({ where: { activityId } });
    await db.userActivityMonthlyStat.deleteMany({ where: { activityId } });
    await db.userActivityYearlyStat.deleteMany({ where: { activityId } });
    await db.userGlobalStat.deleteMany({ where: { userId: { in: [ownerId, otherId] } } });
    await db.userWeeklyReadingStat.deleteMany({ where: { userId: { in: [ownerId, otherId] } } });
    await db.userMonthlyReadingStat.deleteMany({ where: { userId: { in: [ownerId, otherId] } } });
    const events = await db.outboxEvent.findMany({
      where: { aggregateId: { in: [activityId, ...submissions.map((item) => item.id)] } },
      select: { id: true },
    });
    await db.processedEvent.deleteMany({
      where: { eventId: { in: events.map((item) => item.id) } },
    });
    await db.outboxEvent.deleteMany({ where: { id: { in: events.map((item) => item.id) } } });
    await db.auditLog.deleteMany({ where: { actorId: ownerId } });
    await db.activityMember.deleteMany({ where: { activityId } });
    await db.activityRule.deleteMany({ where: { activityId } });
    await db.activity.delete({ where: { id: activityId } });
    await db.user.delete({ where: { id: ownerId } });
    await db.user.delete({ where: { id: otherId } });
    await db.$disconnect();
  });

  it('rejects empty content without creating records, audit or events', async () => {
    await expect(
      createCheckin({ activityId }, ownerId, `empty-${randomUUID()}`, 'req_empty'),
    ).rejects.toMatchObject({ status: 400 });
    expect(await db.checkinSubmission.count({ where: { activityId } })).toBe(0);
  });

  it('rejects Idempotency-Key shorter than 8, longer than 80, or illegal chars (B9-02)', async () => {
    const before = await db.checkinSubmission.count({ where: { activityId } });
    for (const key of ['short7x', `${'a'.repeat(81)}`, 'bad key!!', '中文键值八位以上']) {
      await expect(
        createCheckin({ activityId, text: '键无效' }, ownerId, key, `req_bad_key_${key.length}`),
      ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    }
    expect(await db.checkinSubmission.count({ where: { activityId } })).toBe(before);
  });

  it('rejects text-only when activity minimumContentTypes requires image+text (B4-17)', async () => {
    const original = await db.activityRule.findUniqueOrThrow({ where: { activityId } });
    await db.activityRule.update({
      where: { activityId },
      data: {
        contentRule: {
          text: { enabled: true, required: false, maxLength: 5000 },
          image: { enabled: true, required: false, maxCount: 9 },
          file: { enabled: false, required: false, maxCount: 5 },
          location: { enabled: false, required: false, maxCount: 1 },
          minimumContentTypes: 2,
        },
      },
    });
    const before = await db.checkinSubmission.count({ where: { activityId } });
    try {
      await expect(
        createCheckin(
          { activityId, text: '只有文字不够两种' },
          ownerId,
          `min-types-${randomUUID()}`,
          'req_min_types',
        ),
      ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
      expect(await db.checkinSubmission.count({ where: { activityId } })).toBe(before);
    } finally {
      await db.activityRule.update({
        where: { activityId },
        data: { contentRule: original.contentRule as object },
      });
    }
  });

  it('explains when a checkin is beyond the task end time', async () => {
    await db.activity.update({
      where: { id: activityId },
      data: { endAt: new Date(Date.now() - 60_000) },
    });
    try {
      await expect(
        createCheckin(
          { activityId, text: '次日打卡' },
          ownerId,
          `ended-${randomUUID()}`,
          'req_ended',
        ),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        message: '打卡时间超出结束时间',
      });
    } finally {
      await db.activity.update({ where: { id: activityId }, data: { endAt: null } });
    }
  });

  it('rejects checkin before the task start time', async () => {
    const original = await db.activity.findUniqueOrThrow({ where: { id: activityId } });
    await db.activity.update({
      where: { id: activityId },
      data: { startAt: new Date(Date.now() + 3_600_000), endAt: null },
    });
    try {
      await expect(
        createCheckin(
          { activityId, text: '提前打卡' },
          ownerId,
          `before-start-${randomUUID()}`,
          'req_before_start',
        ),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    } finally {
      await db.activity.update({
        where: { id: activityId },
        data: { startAt: original.startAt, endAt: original.endAt },
      });
    }
  });

  it('atomically creates a version and location snapshot and reuses a stable key', async () => {
    const body = {
      activityId,
      text: '今日学习',
      location: {
        latitude: 23.12911,
        longitude: 113.264385,
        source: 'CHOOSE_LOCATION' as const,
        name: '历史地点',
        capturedAt: new Date().toISOString(),
      },
    };
    const key = `checkin-${randomUUID()}`;
    const first = await createCheckin(body, ownerId, key, 'req_create');
    expect(
      (await db.checkinSubmissionVersion.findUniqueOrThrow({ where: { id: first.versionId } }))
        .title,
    ).toBe('测试打卡');
    const duplicate = await createCheckin(body, ownerId, key, 'req_retry');
    expect(duplicate.id).toBe(first.id);
    expect(await db.checkinSubmission.count({ where: { idempotencyKey: key } })).toBe(1);
    await expect(
      createCheckin({ ...body, title: '另一标题' }, ownerId, key, 'req_title_conflict'),
    ).rejects.toMatchObject({ status: 409 });
    const fact = await db.userActivityDailyStat.findUniqueOrThrow({
      where: {
        activityId_userId_statDate: {
          activityId,
          userId: ownerId,
          statDate: new Date(`${first.targetDate}T00:00:00.000Z`),
        },
      },
    });
    expect(fact).toMatchObject({
      completed: true,
      validSubmissionCount: 1,
      completionSource: 'NORMAL',
      metricVersion: 1,
      currentStreak: 1,
    });
    const location = await db.submissionLocation.findUnique({
      where: { submissionVersionId: first.versionId },
    });
    expect(location?.name).toBe('历史地点');
    expect(await service.location(first.id, ownerId)).toHaveProperty('latitude');
    await expect(service.location(first.id, otherId)).rejects.toMatchObject({ status: 404 });
    await db.activityMember.create({ data: { activityId, userId: otherId, status: 'ACTIVE' } });
    await db.activityRule.update({ where: { activityId }, data: { allowViewOthers: true } });
    const ordinary = await service.location(first.id, otherId);
    expect(ordinary).toHaveProperty('name', '历史地点');
    expect(ordinary).not.toHaveProperty('latitude');
    expect(ordinary).not.toHaveProperty('address');
    expect(
      await db.outboxEvent.count({
        where: { aggregateId: first.id, eventType: 'Checkin.Submitted' },
      }),
    ).toBe(1);
    await expect(
      createCheckin({ activityId, text: '篡改' }, ownerId, key, 'req_conflict'),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('binds an uploaded file to exactly one version in the same transaction', async () => {
    const sessionId = randomUUID();
    const fileId = randomUUID();
    const batchId = randomUUID();
    uploadSessionIds.push(sessionId);
    const objectKey = `uploads/${ownerId}/${activityId}/${sessionId}.png`;
    await db.uploadSession.create({
      data: {
        id: sessionId,
        ownerId,
        activityId,
        batchId,
        requestKey: `file-${sessionId}`,
        requestHash: 'a'.repeat(64),
        bucket: 'local-private',
        objectKey,
        originalName: 'a.png',
        mimeType: 'image/png',
        sizeBytes: 8n,
        category: 'IMAGE',
        status: 'UPLOADED',
        expiresAt: new Date(Date.now() + 600_000),
        uploadedAt: new Date(),
      },
    });
    await db.file.create({
      data: {
        id: fileId,
        uploadSessionId: sessionId,
        ownerId,
        activityId,
        bucket: 'local-private',
        objectKey,
        originalName: 'a.png',
        mimeType: 'image/png',
        sizeBytes: 8n,
        category: 'IMAGE',
        auditStatus: 'PASSED',
        uploadedAt: new Date(),
      },
    });
    await db.activityRule.update({
      where: { activityId },
      data: {
        contentRule: {
          text: { enabled: true, required: false, maxLength: 5000 },
          image: { enabled: true, required: false, maxCount: 9 },
          file: { enabled: false, required: false, maxCount: 5 },
          minimumContentTypes: 1,
        },
      },
    });
    const result = await createCheckin(
      { activityId, fileIds: [fileId], batchId },
      ownerId,
      `file-${randomUUID()}`,
      'req_file',
    );
    expect(await db.file.findUniqueOrThrow({ where: { id: fileId } })).toHaveProperty(
      'status',
      'BOUND',
    );
    expect(
      await db.submissionFile.findUnique({
        where: { submissionVersionId_fileId: { submissionVersionId: result.versionId, fileId } },
      }),
    ).toHaveProperty('submissionVersionId', result.versionId);
    const fileReads = new FileService(client, {} as StorageGateway, {} as UploadPolicy, audit);
    expect(await fileReads.metadata(fileId, ownerId)).toHaveProperty('status', 'BOUND');
    expect(await fileReads.metadata(fileId, otherId)).toHaveProperty('status', 'BOUND');
    await db.activityRule.update({ where: { activityId }, data: { allowViewOthers: false } });
    await expect(fileReads.metadata(fileId, otherId)).rejects.toMatchObject({ status: 404 });
    await expect(
      createCheckin(
        { activityId, fileIds: [fileId], batchId },
        ownerId,
        `again-${randomUUID()}`,
        'req_again',
      ),
    ).rejects.toThrow();
    expect(await db.submissionFile.count({ where: { fileId } })).toBe(1);
  });

  it('rolls back both the submission and daily count when Outbox fails', async () => {
    const before = await db.checkinSubmission.count({ where: { activityId, userId: ownerId } });
    const failing = new CheckinService(
      client,
      files,
      audit,
      {
        enqueue: () => Promise.reject(new Error('outbox unavailable')),
      } as unknown as OutboxService,
      allowContentSafety,
    );
    await expect(
      failing.create(
        { activityId, title: '事务回滚', text: '事务回滚' },
        ownerId,
        `fail-${randomUUID()}`,
        'req_fail',
      ),
    ).rejects.toThrow('outbox unavailable');
    expect(await db.checkinSubmission.count({ where: { activityId, userId: ownerId } })).toBe(
      before,
    );
    expect(
      (
        await db.userActivityDailyStat.findUniqueOrThrow({
          where: {
            activityId_userId_statDate: {
              activityId,
              userId: ownerId,
              statDate: currentStatDate(),
            },
          },
        })
      ).validSubmissionCount,
    ).toBe(before);
  });

  it('serializes same-day requests and returns one result for concurrent retries', async () => {
    const existing = await db.checkinSubmission.count({
      where: { activityId, userId: ownerId, status: 'VALID' },
    });
    const limit = existing + 3;
    await db.activityRule.update({ where: { activityId }, data: { dailySubmissionLimit: limit } });
    await db.userActivityDailyStat.updateMany({
      where: { activityId, userId: ownerId },
      data: { validSubmissionCount: 999, completed: true },
    });
    const key = `race-${randomUUID()}`;
    const body = { activityId, text: '并发打卡' };
    const retries = await Promise.all(
      Array.from({ length: 16 }, (_, index) =>
        createCheckin(body, ownerId, key, `req_retry_${index}`),
      ),
    );
    expect(new Set(retries.map((item) => item.id)).size).toBe(1);
    const rejected = await Promise.allSettled(
      Array.from({ length: 32 }, (_, index) =>
        createCheckin(body, ownerId, `other-${randomUUID()}`, `req_limit_${index}`),
      ),
    );
    expect(rejected.filter((item) => item.status === 'fulfilled')).toHaveLength(2);
    expect(
      rejected
        .filter((item) => item.status === 'rejected')
        .every((item) => {
          const reason: unknown = item.reason;
          return (
            typeof reason === 'object' &&
            reason !== null &&
            'code' in reason &&
            reason.code === 'CHECKIN_DAILY_LIMIT_REACHED'
          );
        }),
    ).toBe(true);
    expect(
      await db.checkinSubmission.count({ where: { activityId, userId: ownerId, status: 'VALID' } }),
    ).toBe(limit);
    const daily = await db.userActivityDailyStat.findUniqueOrThrow({
      where: {
        activityId_userId_statDate: { activityId, userId: ownerId, statDate: currentStatDate() },
      },
    });
    expect(daily.validSubmissionCount).toBe(limit);
    expect(daily.completed).toBe(true);
    const replayAfterLimit = await createCheckin(body, ownerId, key, 'req_after_limit');
    expect(replayAfterLimit.id).toBe(retries[0].id);
    expect(
      await db.outboxEvent.count({
        where: { aggregateId: retries[0].id, eventType: 'Checkin.Submitted' },
      }),
    ).toBe(1);
  });
});
