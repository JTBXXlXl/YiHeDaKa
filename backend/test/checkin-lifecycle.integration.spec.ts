import 'dotenv/config';
import { allowContentSafety } from './content-safety.stub';
import { randomUUID } from 'node:crypto';
import { ActivityStatus, ActivityType, PrismaClient } from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { FileService } from '../src/modules/file/file.service';
import { CheckinService } from '../src/modules/checkin/checkin.service';
import { CheckinLifecycleService } from '../src/modules/checkin/checkin-lifecycle.service';

describe('M4-BE-03 lifecycle against PostgreSQL', () => {
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const audit = new AuditService(client);
  const outbox = new OutboxService(client);
  const assertRetainedMediaSupported = jest.fn();
  const files = {
    assertBindable: jest.fn().mockResolvedValue(undefined),
    assertRetainedMediaSupported,
  } as unknown as FileService;
  const checkin = new CheckinService(client, files, audit, outbox, allowContentSafety);
  const lifecycle = new CheckinLifecycleService(client, files, audit, outbox, allowContentSafety);
  const createCheckin = (...args: Parameters<CheckinService['create']>) =>
    checkin.create(
      { ...args[0], title: args[0].title ?? '测试打卡' },
      args[1],
      args[2],
      args[3],
      args[4],
    );
  const ownerId = randomUUID();
  const memberId = randomUUID();
  const outsiderId = randomUUID();
  const activityId = randomUUID();
  const uploadSessionIds: string[] = [];

  beforeAll(async () => {
    await db.$connect();
    for (const id of [ownerId, memberId, outsiderId])
      await db.user.create({ data: { id, openid: `lifecycle-${id}` } });
    await db.activity.create({
      data: {
        id: activityId,
        ownerId,
        type: ActivityType.CHECKIN,
        title: '版本测试',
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
        members: {
          create: [
            { userId: ownerId, role: 'OWNER', status: 'ACTIVE' },
            { userId: memberId, status: 'ACTIVE' },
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
    const ids = submissions.map((item) => item.id);
    const versions = submissions.flatMap((item) => item.versions.map((version) => version.id));
    await db.checkinOperation.deleteMany({ where: { submissionId: { in: ids } } });
    await db.checkinStatusAudit.deleteMany({ where: { submissionId: { in: ids } } });
    await db.submissionLocation.deleteMany({ where: { submissionVersionId: { in: versions } } });
    await db.submissionFile.deleteMany({ where: { submissionVersionId: { in: versions } } });
    await db.file.deleteMany({ where: { uploadSessionId: { in: uploadSessionIds } } });
    await db.uploadSession.deleteMany({ where: { id: { in: uploadSessionIds } } });
    await db.checkinSubmissionVersion.deleteMany({ where: { id: { in: versions } } });
    await db.checkinSubmission.deleteMany({ where: { id: { in: ids } } });
    // Drop Outbox first so a live Worker cannot recreate projections during teardown.
    const events = await db.outboxEvent.findMany({
      where: { aggregateId: { in: [activityId, ...ids] } },
      select: { id: true },
    });
    await db.processedEvent.deleteMany({
      where: { eventId: { in: events.map((event) => event.id) } },
    });
    await db.outboxEvent.deleteMany({ where: { id: { in: events.map((event) => event.id) } } });
    await db.userActivityDailyStat.deleteMany({ where: { activityId } });
    await db.userActivityMonthlyStat.deleteMany({ where: { activityId } });
    await db.userActivityYearlyStat.deleteMany({ where: { activityId } });
    await db.userWeeklyReadingStat.deleteMany({
      where: { userId: { in: [ownerId, memberId, outsiderId] } },
    });
    await db.userMonthlyReadingStat.deleteMany({
      where: { userId: { in: [ownerId, memberId, outsiderId] } },
    });
    await db.globalLeaderboardParticipation.deleteMany({
      where: { userId: { in: [ownerId, memberId, outsiderId] } },
    });
    await db.auditLog.deleteMany({ where: { targetId: { in: ids } } });
    await db.activityMember.deleteMany({ where: { activityId } });
    await db.activityRule.deleteMany({ where: { activityId } });
    await db.activity.delete({ where: { id: activityId } });
    await db.userGlobalStat.deleteMany({
      where: { userId: { in: [ownerId, memberId, outsiderId] } },
    });
    await db.user.deleteMany({ where: { id: { in: [ownerId, memberId, outsiderId] } } });
    await db.$disconnect();
  });

  it('appends snapshots, soft-deletes, restores and reverses daily counts', async () => {
    const first = await createCheckin(
      {
        activityId,
        text: '原文',
        location: {
          latitude: 23.1,
          longitude: 113.2,
          source: 'CHOOSE_LOCATION',
          name: '旧地点',
          capturedAt: new Date().toISOString(),
        },
      },
      memberId,
      `create-${randomUUID()}`,
      'req_create',
    );
    const editKey = `edit-${randomUUID()}`;
    const editBody = {
      text: '新文',
      location: {
        latitude: 23.2,
        longitude: 113.3,
        source: 'CURRENT_LOCATION' as const,
        name: '新地点',
        capturedAt: new Date().toISOString(),
      },
    };
    const edit = await lifecycle.edit(first.id, memberId, editKey, editBody, 'req_edit');
    const replay = await lifecycle.edit(
      first.id,
      memberId,
      editKey,
      { location: editBody.location, text: editBody.text },
      'req_edit_again',
    );
    expect(replay.versionId).toBe(edit.versionId);
    expect(edit.versionId).not.toBe(first.versionId);
    const versions = await db.checkinSubmissionVersion.findMany({
      where: { submissionId: first.id },
      orderBy: { versionNo: 'asc' },
    });
    expect(versions.map((item) => item.contentText)).toEqual(['原文', '新文']);
    await expect(
      lifecycle.edit(first.id, memberId, `noop-${randomUUID()}`, {}, 'req_noop'),
    ).rejects.toMatchObject({ status: 409 });
    expect(
      await db.submissionLocation.findUnique({ where: { submissionVersionId: first.versionId } }),
    ).toHaveProperty('name', '旧地点');
    await expect(
      lifecycle.edit(first.id, outsiderId, `bad-${randomUUID()}`, { text: '越权' }, 'req_bad'),
    ).rejects.toMatchObject({ status: 404 });
    await db.checkinSubmission.update({
      where: { id: first.id },
      data: { submittedAt: new Date(Date.now() - 25 * 3_600_000) },
    });
    await expect(
      lifecycle.edit(first.id, memberId, `late-${randomUUID()}`, { text: '过期' }, 'req_late'),
    ).rejects.toMatchObject({ status: 409 });
    const delKey = `del-${randomUUID()}`;
    const deleted = await lifecycle.changeStatus(
      first.id,
      memberId,
      delKey,
      'DELETE',
      { reason: '误发' },
      'req_delete',
    );
    expect(deleted.status).toBe('DELETED');
    expect(
      (
        await db.userActivityDailyStat.findUniqueOrThrow({
          where: {
            activityId_userId_statDate: {
              activityId,
              userId: memberId,
              statDate: new Date(`${first.targetDate}T00:00:00.000Z`),
            },
          },
        })
      ).validSubmissionCount,
    ).toBe(0);
    expect(
      (
        await lifecycle.changeStatus(
          first.id,
          memberId,
          delKey,
          'DELETE',
          { reason: '误发' },
          'req_delete_again',
        )
      ).status,
    ).toBe('DELETED');
    const restored = await lifecycle.changeStatus(
      first.id,
      memberId,
      `restore-${randomUUID()}`,
      'RESTORE',
      {},
      'req_restore',
    );
    expect(restored.status).toBe('VALID');
    expect(
      (
        await db.userActivityDailyStat.findUniqueOrThrow({
          where: {
            activityId_userId_statDate: {
              activityId,
              userId: memberId,
              statDate: new Date(`${first.targetDate}T00:00:00.000Z`),
            },
          },
        })
      ).validSubmissionCount,
    ).toBe(1);
    const latest = await db.checkinSubmissionVersion.findFirstOrThrow({
      where: { submissionId: first.id },
      orderBy: { versionNo: 'desc' },
      include: { location: true },
    });
    expect(latest.changeType).toBe('RESTORE');
    expect(latest.location?.name).toBe('新地点');
    expect(await db.checkinStatusAudit.count({ where: { submissionId: first.id } })).toBe(2);
    const failing = new CheckinLifecycleService(
      client,
      files,
      audit,
      {
        enqueue: () => Promise.reject(new Error('outbox unavailable')),
      } as unknown as OutboxService,
      allowContentSafety,
    );
    await expect(
      failing.changeStatus(first.id, memberId, `fail-${randomUUID()}`, 'DELETE', {}, 'req_fail'),
    ).rejects.toThrow('outbox unavailable');
    expect(
      await db.checkinSubmission.findUniqueOrThrow({ where: { id: first.id } }),
    ).toHaveProperty('status', 'VALID');
    expect(await db.checkinStatusAudit.count({ where: { submissionId: first.id } })).toBe(2);
    expect(
      (
        await db.userActivityDailyStat.findUniqueOrThrow({
          where: {
            activityId_userId_statDate: {
              activityId,
              userId: memberId,
              statDate: new Date(`${first.targetDate}T00:00:00.000Z`),
            },
          },
        })
      ).validSubmissionCount,
    ).toBe(1);
  });

  it('rejects expired restore and restricts void to the activity owner', async () => {
    const first = await createCheckin(
      { activityId, text: '待作废' },
      memberId,
      `create-${randomUUID()}`,
      'req_create_void',
    );
    await expect(
      lifecycle.changeStatus(
        first.id,
        outsiderId,
        `void-${randomUUID()}`,
        'VOID',
        { reason: '违规' },
        'req_unauthorized',
      ),
    ).rejects.toMatchObject({ status: 404 });
    await lifecycle.changeStatus(
      first.id,
      memberId,
      `delete-${randomUUID()}`,
      'DELETE',
      {},
      'req_delete_old',
    );
    await db.checkinSubmission.update({
      where: { id: first.id },
      data: { deletedAt: new Date(Date.now() - 8 * 86_400_000) },
    });
    await expect(
      lifecycle.changeStatus(
        first.id,
        memberId,
        `restore-${randomUUID()}`,
        'RESTORE',
        {},
        'req_expired',
      ),
    ).rejects.toMatchObject({ status: 409 });
    const second = await createCheckin(
      { activityId, text: '作废对象' },
      memberId,
      `create-${randomUUID()}`,
      'req_create_second',
    );
    await expect(
      lifecycle.changeStatus(
        second.id,
        ownerId,
        `void-${randomUUID()}`,
        'VOID',
        {},
        'req_missing_reason',
      ),
    ).rejects.toMatchObject({ status: 400 });
    const voided = await lifecycle.changeStatus(
      second.id,
      ownerId,
      `void-${randomUUID()}`,
      'VOID',
      { reason: '违规内容' },
      'req_void',
    );
    expect(voided.status).toBe('VOIDED');
    expect(
      await db.checkinStatusAudit.count({ where: { submissionId: second.id, toStatus: 'VOIDED' } }),
    ).toBe(1);
  });

  it('retains the same bound attachment in old and new version snapshots', async () => {
    assertRetainedMediaSupported.mockClear();
    const sessionId = randomUUID();
    const fileId = randomUUID();
    const batchId = randomUUID();
    uploadSessionIds.push(sessionId);
    const objectKey = `uploads/${memberId}/${activityId}/${sessionId}.png`;
    await db.uploadSession.create({
      data: {
        id: sessionId,
        ownerId: memberId,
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
        ownerId: memberId,
        activityId,
        bucket: 'local-private',
        objectKey,
        originalName: 'a.png',
        mimeType: 'image/png',
        sizeBytes: 8n,
        category: 'IMAGE',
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
    const first = await createCheckin(
      { activityId, text: '旧正文', fileIds: [fileId], batchId },
      memberId,
      `create-${randomUUID()}`,
      'req_file_create',
    );
    const edited = await lifecycle.edit(
      first.id,
      memberId,
      `edit-${randomUUID()}`,
      { text: '新正文' },
      'req_file_edit',
    );
    expect(edited.versionId).not.toBe(first.versionId);
    expect(assertRetainedMediaSupported).toHaveBeenCalledWith([
      expect.objectContaining({ id: fileId, category: 'IMAGE', sizeBytes: 8n, deletedAt: null }),
    ]);
    const versions = await db.checkinSubmissionVersion.findMany({
      where: { submissionId: first.id },
      include: { files: true },
      orderBy: { versionNo: 'asc' },
    });
    expect(
      versions.map((item) => [item.contentText, item.files.map((file) => file.fileId)]),
    ).toEqual([
      ['旧正文', [fileId]],
      ['新正文', [fileId]],
    ]);
    expect(await db.file.findUniqueOrThrow({ where: { id: fileId } })).toHaveProperty(
      'status',
      'BOUND',
    );
  });

  it('refuses restore when another valid submission has filled the original day quota', async () => {
    const baseline = await db.checkinSubmission.count({
      where: { activityId, userId: memberId, status: 'VALID' },
    });
    await db.activityRule.update({
      where: { activityId },
      data: { dailySubmissionLimit: baseline + 1 },
    });
    const removed = await createCheckin(
      { activityId, text: '先提交' },
      memberId,
      `create-${randomUUID()}`,
      'req_quota_a',
    );
    await lifecycle.changeStatus(
      removed.id,
      memberId,
      `delete-${randomUUID()}`,
      'DELETE',
      {},
      'req_quota_delete',
    );
    await createCheckin(
      { activityId, text: '占用额度' },
      memberId,
      `create-${randomUUID()}`,
      'req_quota_b',
    );
    await expect(
      lifecycle.changeStatus(
        removed.id,
        memberId,
        `restore-${randomUUID()}`,
        'RESTORE',
        {},
        'req_quota_restore',
      ),
    ).rejects.toMatchObject({ code: 'CHECKIN_DAILY_LIMIT_REACHED' });
    expect(
      await db.checkinSubmission.findUniqueOrThrow({ where: { id: removed.id } }),
    ).toHaveProperty('status', 'DELETED');
  });

  it('refuses edits on DELETED or VOIDED rows, late edits, and creates past daily limit', async () => {
    await db.activityRule.update({
      where: { activityId },
      data: { dailySubmissionLimit: 10 },
    });
    const deletedRow = await createCheckin(
      { activityId, text: '待删再编' },
      memberId,
      `create-${randomUUID()}`,
      'req_p2_del_create',
    );
    await lifecycle.changeStatus(
      deletedRow.id,
      memberId,
      `delete-${randomUUID()}`,
      'DELETE',
      { reason: '误发' },
      'req_p2_delete',
    );
    await expect(
      lifecycle.edit(
        deletedRow.id,
        memberId,
        `edit-${randomUUID()}`,
        { text: '已删不可编' },
        'req_p2_edit_deleted',
      ),
    ).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });

    const voidTarget = await createCheckin(
      { activityId, text: '待作废再编' },
      memberId,
      `create-${randomUUID()}`,
      'req_p2_void_create',
    );
    await lifecycle.changeStatus(
      voidTarget.id,
      ownerId,
      `void-${randomUUID()}`,
      'VOID',
      { reason: '违规' },
      'req_p2_void',
    );
    await expect(
      lifecycle.edit(
        voidTarget.id,
        memberId,
        `edit-${randomUUID()}`,
        { text: '已作废不可编' },
        'req_p2_edit_voided',
      ),
    ).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });

    const lateTarget = await createCheckin(
      { activityId, text: '待超时编辑' },
      memberId,
      `create-${randomUUID()}`,
      'req_p2_late_create',
    );
    await db.checkinSubmission.update({
      where: { id: lateTarget.id },
      data: { submittedAt: new Date(Date.now() - 25 * 3_600_000) },
    });
    await expect(
      lifecycle.edit(
        lateTarget.id,
        memberId,
        `edit-${randomUUID()}`,
        { text: '超 24 小时' },
        'req_p2_edit_late',
      ),
    ).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });

    const validCount = await db.checkinSubmission.count({
      where: { activityId, userId: memberId, status: 'VALID' },
    });
    await db.activityRule.update({
      where: { activityId },
      data: { dailySubmissionLimit: Math.max(validCount, 1) },
    });
    await expect(
      createCheckin(
        { activityId, text: '超日上限' },
        memberId,
        `create-${randomUUID()}`,
        'req_p2_limit_create',
      ),
    ).rejects.toMatchObject({ code: 'CHECKIN_DAILY_LIMIT_REACHED' });
  });

  it('serializes concurrent delete and restore without double-counting (B4-18)', async () => {
    await db.activityRule.update({
      where: { activityId },
      data: { dailySubmissionLimit: 10 },
    });
    const row = await createCheckin(
      { activityId, text: '并发删恢' },
      memberId,
      `create-${randomUUID()}`,
      'req_race_create',
    );
    const delKey = `del-race-${randomUUID()}`;
    const restoreKey = `restore-race-${randomUUID()}`;
    const [a, b] = await Promise.allSettled([
      lifecycle.changeStatus(
        row.id,
        memberId,
        delKey,
        'DELETE',
        { reason: '并发删' },
        'req_race_del',
      ),
      lifecycle.changeStatus(
        row.id,
        memberId,
        restoreKey,
        'RESTORE',
        { reason: '并发恢' },
        'req_race_restore',
      ),
    ]);
    const outcomes = [a, b].map((item) =>
      item.status === 'fulfilled'
        ? item.value.status
        : (item.reason as { status?: number })?.status,
    );
    // One path succeeds to a terminal consistent state; the other may 409 if order conflicts.
    expect(outcomes.filter((x) => x === 'DELETED' || x === 'VALID' || x === 409).length).toBe(2);
    const final = await db.checkinSubmission.findUniqueOrThrow({ where: { id: row.id } });
    expect(['VALID', 'DELETED']).toContain(final.status);
    const daily = await db.userActivityDailyStat.findUniqueOrThrow({
      where: {
        activityId_userId_statDate: {
          activityId,
          userId: memberId,
          statDate: new Date(`${row.targetDate}T00:00:00.000Z`),
        },
      },
    });
    const validOnDay = await db.checkinSubmission.count({
      where: {
        activityId,
        userId: memberId,
        targetDate: new Date(`${row.targetDate}T00:00:00.000Z`),
        status: 'VALID',
      },
    });
    expect(daily.validSubmissionCount).toBe(validOnDay);
  });

  it('keeps daily quota when create races restore after delete (B9-14)', async () => {
    const baseline = await db.checkinSubmission.count({
      where: { activityId, userId: memberId, status: 'VALID' },
    });
    await db.activityRule.update({
      where: { activityId },
      data: { dailySubmissionLimit: baseline + 1 },
    });
    const removed = await createCheckin(
      { activityId, text: 'B9-14 待删' },
      memberId,
      `create-${randomUUID()}`,
      'req_b914_create',
    );
    await lifecycle.changeStatus(
      removed.id,
      memberId,
      `delete-${randomUUID()}`,
      'DELETE',
      { reason: '腾额度' },
      'req_b914_delete',
    );
    const results = await Promise.allSettled([
      createCheckin(
        { activityId, text: 'B9-14 新提交' },
        memberId,
        `create-${randomUUID()}`,
        'req_b914_race_create',
      ),
      lifecycle.changeStatus(
        removed.id,
        memberId,
        `restore-${randomUUID()}`,
        'RESTORE',
        {},
        'req_b914_race_restore',
      ),
    ]);
    const fulfilled = results.filter((row) => row.status === 'fulfilled');
    const rejected = results.filter((row) => row.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toMatchObject({ code: 'CHECKIN_DAILY_LIMIT_REACHED' });
    const validToday = await db.checkinSubmission.count({
      where: {
        activityId,
        userId: memberId,
        targetDate: new Date(`${removed.targetDate}T00:00:00.000Z`),
        status: 'VALID',
      },
    });
    expect(validToday).toBe(baseline + 1);
    const daily = await db.userActivityDailyStat.findUniqueOrThrow({
      where: {
        activityId_userId_statDate: {
          activityId,
          userId: memberId,
          statDate: new Date(`${removed.targetDate}T00:00:00.000Z`),
        },
      },
    });
    expect(daily.validSubmissionCount).toBe(validToday);
  });
});
