import 'dotenv/config';
import { allowContentSafety } from './content-safety.stub';
import { randomUUID } from 'node:crypto';
import { ActivityStatus, ActivityType, PrismaClient } from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { CheckinService } from '../src/modules/checkin/checkin.service';
import { FileService } from '../src/modules/file/file.service';
import { CheckinHistoryService } from '../src/modules/checkin/checkin-history.service';
import { HistoryScope } from '../src/modules/checkin/checkin-history.dto';
import { CheckinLifecycleService } from '../src/modules/checkin/checkin-lifecycle.service';
import { FileAccessMode } from '../src/modules/file/file.dto';
import { StorageGateway } from '../src/modules/file/storage.gateway';
import { UploadPolicy } from '../src/modules/file/upload.policy';

jest.setTimeout(30_000);

describe('M9-BE-03 audio and book checkin against PostgreSQL', () => {
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const userId = randomUUID(),
    outsiderId = randomUUID(),
    activityId = randomUUID();
  const sessionIds: string[] = [];
  const files = {
    assertBindable: jest.fn().mockResolvedValue(undefined),
    assertRetainedMediaSupported: jest.fn(),
  } as unknown as FileService;
  const service = new CheckinService(
    client,
    files,
    new AuditService(client),
    new OutboxService(client),
    allowContentSafety,
  );
  const createCheckin = (...args: Parameters<CheckinService['create']>) =>
    service.create(
      { ...args[0], title: args[0].title ?? '测试打卡' },
      args[1],
      args[2],
      args[3],
      args[4],
    );
  const history = new CheckinHistoryService(client);
  const lifecycle = new CheckinLifecycleService(
    client,
    files,
    new AuditService(client),
    new OutboxService(client),
    allowContentSafety,
  );
  let firstId = '';
  const rule = {
    text: { enabled: false, required: false, maxLength: 5000 },
    image: { enabled: false, required: false, maxCount: 9 },
    file: { enabled: false, required: false, maxCount: 5 },
    audio: {
      enabled: true,
      required: true,
      maxCount: 1,
      minDurationMs: 3000,
      maxDurationMs: 600000,
    },
    minimumContentTypes: 1,
  };

  async function audio(durationMs: number) {
    const sessionId = randomUUID(),
      fileId = randomUUID(),
      batchId = randomUUID();
    sessionIds.push(sessionId);
    const objectKey = `uploads/${userId}/${activityId}/${sessionId}.m4a`;
    await db.uploadSession.create({
      data: {
        id: sessionId,
        ownerId: userId,
        activityId,
        batchId,
        requestKey: `audio-${sessionId}`,
        requestHash: 'a'.repeat(64),
        bucket: 'local-private',
        objectKey,
        originalName: 'voice.m4a',
        mimeType: 'audio/mp4',
        sizeBytes: 100n,
        category: 'AUDIO',
        status: 'UPLOADED',
        expiresAt: new Date(Date.now() + 600000),
        uploadedAt: new Date(),
      },
    });
    await db.file.create({
      data: {
        id: fileId,
        uploadSessionId: sessionId,
        ownerId: userId,
        activityId,
        bucket: 'local-private',
        objectKey,
        originalName: 'voice.m4a',
        mimeType: 'audio/mp4',
        sizeBytes: 100n,
        category: 'AUDIO',
        auditStatus: 'PASSED',
        uploadedAt: new Date(),
        audioDurationMs: durationMs,
      },
    });
    return { fileId, batchId };
  }

  beforeAll(async () => {
    await db.$connect();
    await db.user.createMany({
      data: [userId, outsiderId].map((id) => ({ id, openid: `audio-checkin-${id}` })),
    });
    await db.activity.create({
      data: {
        id: activityId,
        ownerId: userId,
        type: ActivityType.CHECKIN,
        title: '朗读',
        startAt: new Date(Date.now() - 86400000),
        status: ActivityStatus.PUBLISHED,
        rule: {
          create: {
            frequencyType: 'DAILY',
            dailySubmissionLimit: 5,
            allowViewOthers: true,
            contentRule: rule,
          },
        },
        members: {
          create: [
            { userId, role: 'OWNER', status: 'ACTIVE' },
            { userId: outsiderId, status: 'ACTIVE' },
          ],
        },
      },
    });
  });

  afterAll(async () => {
    const submissions = await db.checkinSubmission.findMany({
      where: { activityId },
      select: { id: true, versions: { select: { id: true } } },
    });
    const ids = submissions.map((row) => row.id),
      versions = submissions.flatMap((row) => row.versions.map((version) => version.id));
    const events = await db.outboxEvent.findMany({
      where: { aggregateId: { in: ids } },
      select: { id: true },
    });
    await db.processedEvent.deleteMany({ where: { eventId: { in: events.map((row) => row.id) } } });
    await db.outboxEvent.deleteMany({ where: { id: { in: events.map((row) => row.id) } } });
    await db.auditLog.deleteMany({ where: { actorId: userId } });
    await db.submissionFile.deleteMany({ where: { submissionVersionId: { in: versions } } });
    await db.checkinOperation.deleteMany({ where: { submissionId: { in: ids } } });
    await db.checkinStatusAudit.deleteMany({ where: { submissionId: { in: ids } } });
    await db.checkinSubmissionVersion.deleteMany({ where: { id: { in: versions } } });
    await db.checkinSubmission.deleteMany({ where: { id: { in: ids } } });
    await db.file.deleteMany({ where: { uploadSessionId: { in: sessionIds } } });
    await db.uploadSession.deleteMany({ where: { id: { in: sessionIds } } });
    await db.activityBookBinding.deleteMany({ where: { activityId } });
    await db.book.deleteMany({ where: { createdByUserId: { in: [userId, outsiderId] } } });
    await db.userActivityDailyStat.deleteMany({ where: { activityId } });
    await db.userActivityMonthlyStat.deleteMany({ where: { activityId } });
    await db.userActivityYearlyStat.deleteMany({ where: { activityId } });
    await db.userGlobalStat.deleteMany({ where: { userId: { in: [userId, outsiderId] } } });
    await db.userWeeklyReadingStat.deleteMany({
      where: { userId: { in: [userId, outsiderId] } },
    });
    await db.userMonthlyReadingStat.deleteMany({
      where: { userId: { in: [userId, outsiderId] } },
    });
    await db.globalLeaderboardParticipation.deleteMany({
      where: { userId: { in: [userId, outsiderId] } },
    });
    await db.activityMember.deleteMany({ where: { activityId } });
    await db.activityRule.deleteMany({ where: { activityId } });
    await db.activity.delete({ where: { id: activityId } });
    await db.user.deleteMany({ where: { id: { in: [userId, outsiderId] } } });
    await db.$disconnect();
  });

  it('rejects missing or invalid audio without a completion day', async () => {
    await expect(
      createCheckin({ activityId }, userId, `missing-${randomUUID()}`, 'req_missing'),
    ).rejects.toMatchObject({ code: 'AUDIO_REQUIRED' });
    const short = await audio(2999);
    await expect(
      createCheckin(
        { activityId, fileIds: [short.fileId], batchId: short.batchId },
        userId,
        `short-${randomUUID()}`,
        'req_short',
      ),
    ).rejects.toMatchObject({ code: 'AUDIO_DURATION_OUT_OF_RANGE' });
    expect(await db.checkinSubmission.count({ where: { activityId } })).toBe(0);
    expect(await db.userActivityDailyStat.count({ where: { activityId, completed: true } })).toBe(
      0,
    );
  });

  it('enforces D1 book binding and preserves snapshot and v1 event on retry', async () => {
    const book = await db.book.create({ data: { title: '原书名', createdByUserId: userId } });
    const other = await db.book.create({ data: { title: '其他书', createdByUserId: outsiderId } });
    await db.activityBookBinding.create({
      data: { activityId, bookId: book.id, boundByUserId: userId },
    });
    const firstAudio = await audio(3000);
    await expect(
      createCheckin(
        { activityId, fileIds: [firstAudio.fileId], batchId: firstAudio.batchId },
        userId,
        `no-book-${randomUUID()}`,
        'req_no_book',
      ),
    ).rejects.toMatchObject({ code: 'BOOK_REQUIRED' });
    await expect(
      createCheckin(
        { activityId, bookId: other.id, fileIds: [firstAudio.fileId], batchId: firstAudio.batchId },
        userId,
        `wrong-book-${randomUUID()}`,
        'req_wrong_book',
      ),
    ).rejects.toMatchObject({ code: 'BOOK_NOT_IN_ACTIVITY' });
    const key = `valid-${randomUUID()}`;
    const body = {
      activityId,
      bookId: book.id,
      fileIds: [firstAudio.fileId],
      batchId: firstAudio.batchId,
    };
    const first = await createCheckin(body, userId, key, 'req_valid');
    firstId = first.id;
    const retry = await createCheckin(body, userId, key, 'req_retry');
    expect(retry.id).toBe(first.id);
    await expect(
      createCheckin({ ...body, bookId: other.id }, userId, key, 'req_changed_book'),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(first.bookTitle).toBe('原书名');
    expect(
      (await db.checkinSubmissionVersion.findUniqueOrThrow({ where: { id: first.versionId } }))
        .bookId,
    ).toBe(book.id);
    const event = await db.outboxEvent.findFirstOrThrow({
      where: { aggregateId: first.id, eventType: 'Checkin.Submitted' },
    });
    expect(event.payload).toMatchObject({
      bookId: book.id,
      audioDurationMs: 3000,
      audioFileIds: [firstAudio.fileId],
    });
    const ownDetail = await history.detail(userId, first.id);
    expect(ownDetail.version.audio).toEqual({
      fileId: firstAudio.fileId,
      durationMs: 3000,
      canPlay: true,
    });
    expect(JSON.stringify(ownDetail)).not.toContain('uploads/');
    // M9：allowViewOthers 可见正文，但不暴露他人录音元数据；播放权仅本人与活动发起人。
    const visibleDetail = await history.detail(outsiderId, first.id);
    expect(visibleDetail.version.audio).toBeNull();
    expect(visibleDetail.version.files.map((file) => file.id)).toEqual([]);
    expect((await history.version(outsiderId, first.id, 1)).audio).toBeNull();
    expect(
      (await history.versions(outsiderId, first.id, { page: 1, pageSize: 20 })).items[0].audio,
    ).toBeNull();
    const day = await history.day(userId, first.targetDate, {
      page: 1,
      pageSize: 20,
      scope: HistoryScope.OWN,
    });
    expect(day.items.find((item) => item.id === first.id)?.audio).toEqual(ownDetail.version.audio);
    const visibleDay = await history.day(outsiderId, first.targetDate, {
      page: 1,
      pageSize: 20,
      scope: HistoryScope.VISIBLE,
    });
    expect(visibleDay.items.find((item) => item.id === first.id)).toMatchObject({
      audio: null,
      fileCount: 0,
    });
    const head = jest.fn().mockResolvedValue({ sizeBytes: 100, mimeType: 'audio/mp4', etag: 'ok' });
    const storage = {
      head,
      accessUrl: jest
        .fn()
        .mockReturnValue({ url: 'https://example.test/short', expiresAt: new Date() }),
    } as unknown as StorageGateway;
    const access = new FileService(client, storage, {} as UploadPolicy, new AuditService(client));
    await expect(
      access.access(firstAudio.fileId, outsiderId, FileAccessMode.PREVIEW),
    ).rejects.toBeTruthy();
    await expect(
      access.access(firstAudio.fileId, userId, FileAccessMode.PREVIEW),
    ).resolves.toHaveProperty('url');
    expect(head).toHaveBeenCalled();
    expect(
      await db.outboxEvent.count({
        where: { aggregateId: first.id, eventType: 'Checkin.Submitted' },
      }),
    ).toBe(1);
    await db.activityBookBinding.delete({
      where: { activityId_bookId: { activityId, bookId: book.id } },
    });
    await db.book.update({
      where: { id: book.id },
      data: { title: '后来改名', status: 'ARCHIVED' },
    });
    expect((await history.detail(userId, first.id)).version.bookTitle).toBe('原书名');
  });

  it('allows zero-binding audio without a book and counts same-day completion once', async () => {
    const secondAudio = await audio(5000);
    const second = await createCheckin(
      { activityId, fileIds: [secondAudio.fileId], batchId: secondAudio.batchId },
      userId,
      `zero-${randomUUID()}`,
      'req_zero',
    );
    expect(second.bookId).toBeNull();
    const rows = await db.userActivityDailyStat.findMany({
      where: { activityId, userId, completed: true },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].completed).toBe(true);
    expect(rows[0].validSubmissionCount).toBe(2);
  });

  it('retains the book snapshot across audio edit, delete and restore', async () => {
    const replacement = await audio(5500);
    await lifecycle.edit(
      firstId,
      userId,
      `edit-${randomUUID()}`,
      { fileIds: [replacement.fileId], batchId: replacement.batchId },
      'req_audio_edit',
    );
    let latest = await history.detail(userId, firstId);
    expect(latest.version.bookTitle).toBe('原书名');
    expect(latest.version.files.map((file) => file.id)).toEqual([replacement.fileId]);
    await lifecycle.changeStatus(
      firstId,
      userId,
      `delete-${randomUUID()}`,
      'DELETE',
      {},
      'req_audio_delete',
    );
    expect((await history.detail(userId, firstId)).version.audio?.canPlay).toBe(false);
    expect(
      (
        await db.userActivityDailyStat.findFirstOrThrow({
          where: { activityId, userId, completed: true },
        })
      ).validSubmissionCount,
    ).toBe(1);
    await lifecycle.changeStatus(
      firstId,
      userId,
      `restore-${randomUUID()}`,
      'RESTORE',
      {},
      'req_audio_restore',
    );
    latest = await history.detail(userId, firstId);
    expect(latest.version.audio?.canPlay).toBe(true);
    expect(latest.version.bookTitle).toBe('原书名');
    expect(latest.version.files.map((file) => file.id)).toEqual([replacement.fileId]);
    expect(
      (
        await db.userActivityDailyStat.findFirstOrThrow({
          where: { activityId, userId, completed: true },
        })
      ).validSubmissionCount,
    ).toBe(2);
  });

  it('accepts an owned book on a zero-binding activity and hides another user private book', async () => {
    const owned = await db.book.create({ data: { title: '自建书', createdByUserId: userId } });
    const privateBook = await db.book.findFirstOrThrow({ where: { createdByUserId: outsiderId } });
    const recording = await audio(4000);
    await expect(
      createCheckin(
        {
          activityId,
          bookId: privateBook.id,
          fileIds: [recording.fileId],
          batchId: recording.batchId,
        },
        userId,
        `foreign-${randomUUID()}`,
        'req_foreign',
      ),
    ).rejects.toMatchObject({ code: 'BOOK_NOT_IN_ACTIVITY' });
    const result = await createCheckin(
      { activityId, bookId: owned.id, fileIds: [recording.fileId], batchId: recording.batchId },
      userId,
      `owned-${randomUUID()}`,
      'req_owned',
    );
    expect(result.bookId).toBe(owned.id);
    expect(result.bookTitle).toBe('自建书');
  });

  it('revokes another submitter’s audio access when the activity owner leaves', async () => {
    const current = await db.checkinSubmission.findUniqueOrThrow({ where: { id: firstId } });
    const currentVersion = await db.checkinSubmissionVersion.findUniqueOrThrow({
      where: {
        submissionId_versionNo: { submissionId: firstId, versionNo: current.currentVersion },
      },
    });
    const binding = await db.submissionFile.findFirstOrThrow({
      where: { submissionVersionId: currentVersion.id, file: { category: 'AUDIO' } },
      include: { file: true },
    });
    const bound = binding.file;
    const storage = {
      head: jest.fn().mockResolvedValue({
        sizeBytes: Number(bound.sizeBytes),
        mimeType: bound.mimeType,
        etag: bound.etag,
      }),
      accessUrl: jest
        .fn()
        .mockReturnValue({ url: 'https://example.test/short', expiresAt: new Date() }),
    } as unknown as StorageGateway;
    const access = new FileService(client, storage, {} as UploadPolicy, new AuditService(client));
    await db.activity.update({ where: { id: activityId }, data: { ownerId: outsiderId } });
    try {
      await expect(
        access.access(bound.id, outsiderId, FileAccessMode.PREVIEW),
      ).resolves.toHaveProperty('url');
      await db.activityMember.update({
        where: { activityId_userId: { activityId, userId: outsiderId } },
        data: { status: 'LEFT' },
      });
      await expect(
        access.access(bound.id, outsiderId, FileAccessMode.PREVIEW),
      ).rejects.toMatchObject({ status: 404 });
    } finally {
      await db.activityMember.update({
        where: { activityId_userId: { activityId, userId: outsiderId } },
        data: { status: 'ACTIVE' },
      });
      await db.activity.update({ where: { id: activityId }, data: { ownerId: userId } });
    }
  });
});
