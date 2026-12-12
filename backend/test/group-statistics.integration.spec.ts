import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { projectGroupUser } from '../src/modules/statistics/group-statistics.projector';
import { projectPersonalUser } from '../src/modules/statistics/personal-statistics.projector';
import { PersonalReadingService } from '../src/modules/statistics/personal-reading.service';
import { PrismaService } from '../src/database/prisma.service';

describe('M10-BE-02 group projection against PostgreSQL', () => {
  const db = new PrismaClient();
  const userId = randomUUID(),
    groupId = randomUUID();
  const activityA = randomUUID(),
    activityB = randomUUID(),
    personal = randomUUID();
  const submissionId = randomUUID(),
    versionId = randomUUID(),
    bookId = randomUUID();
  const sessionId = randomUUID(),
    fileId = randomUUID();
  const day = new Date('2026-11-17T00:00:00.000Z');
  const read = async () => db.$queryRaw<
    Array<{
      completed_days: number;
      leaderboard_completed_days: number;
      book_count: number;
      recording_count: number;
      recording_duration_ms: bigint;
    }>
  >`
    SELECT completed_days,leaderboard_completed_days,book_count,recording_count,recording_duration_ms FROM user_group_weekly_stats WHERE group_id=${groupId}::uuid AND user_id=${userId}::uuid`;
  const project = () =>
    db.$transaction((tx) => projectGroupUser(tx, groupId, userId), { timeout: 60_000 });

  beforeAll(async () => {
    await db.$connect();
    await db.user.create({ data: { id: userId, openid: `group-stats-${userId}` } });
    await db.group.create({ data: { id: groupId, ownerId: userId, name: '统计测试群' } });
    for (const [id, scope] of [
      [activityA, groupId],
      [activityB, groupId],
      [personal, null],
    ] as const) {
      await db.activity.create({
        data: {
          id,
          ownerId: userId,
          groupId: scope,
          type: 'CHECKIN',
          title: '打卡',
          startAt: day,
          status: 'PUBLISHED',
        },
      });
      await db.userActivityDailyStat.create({
        data: {
          activityId: id,
          userId,
          statDate: id === personal ? new Date('2026-11-18T00:00:00.000Z') : day,
          required: true,
          completed: true,
          validSubmissionCount: 1,
          firstSubmittedAt: day,
          onTime: true,
        },
      });
    }
    await db.book.create({ data: { id: bookId, title: '测试书', createdByUserId: userId } });
    await db.checkinSubmission.create({
      data: {
        id: submissionId,
        activityId: activityA,
        userId,
        targetDate: day,
        submittedAt: day,
        idempotencyKey: `group-stats-${submissionId}`,
        requestHash: 'a'.repeat(64),
      },
    });
    await db.checkinSubmissionVersion.create({
      data: {
        id: versionId,
        submissionId,
        versionNo: 1,
        bookId,
        bookTitle: '测试书',
        changeType: 'CREATE',
        createdBy: userId,
      },
    });
    const objectKey = `uploads/${userId}/${activityA}/${sessionId}.m4a`;
    await db.uploadSession.create({
      data: {
        id: sessionId,
        ownerId: userId,
        activityId: activityA,
        batchId: randomUUID(),
        requestKey: `group-stats-${sessionId}`,
        requestHash: 'b'.repeat(64),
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
        activityId: activityA,
        bucket: 'local-private',
        objectKey,
        originalName: 'voice.m4a',
        mimeType: 'audio/mp4',
        sizeBytes: 100n,
        category: 'AUDIO',
        status: 'BOUND',
        uploadedAt: new Date(),
        audioDurationMs: 3200,
      },
    });
    await db.submissionFile.create({
      data: { submissionVersionId: versionId, fileId, position: 0 },
    });
  });
  afterAll(async () => {
    await db.$executeRaw`DELETE FROM user_group_weekly_stats WHERE group_id=${groupId}::uuid`;
    await db.$executeRaw`DELETE FROM user_group_monthly_stats WHERE group_id=${groupId}::uuid`;
    await db.$executeRaw`DELETE FROM user_weekly_reading_stats WHERE user_id=${userId}::uuid`;
    await db.$executeRaw`DELETE FROM user_monthly_reading_stats WHERE user_id=${userId}::uuid`;
    await db.submissionFile.deleteMany({ where: { submissionVersionId: versionId } });
    await db.file.delete({ where: { id: fileId } });
    await db.uploadSession.delete({ where: { id: sessionId } });
    await db.checkinSubmissionVersion.delete({ where: { id: versionId } });
    await db.checkinSubmission.delete({ where: { id: submissionId } });
    await db.book.delete({ where: { id: bookId } });
    await db.userActivityDailyStat.deleteMany({ where: { userId } });
    await db.activity.deleteMany({ where: { id: { in: [activityA, activityB, personal] } } });
    await db.group.delete({ where: { id: groupId } });
    await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  });

  it('deduplicates days across group activities, excludes personal activity, and reverses invalid submissions', async () => {
    await project();
    const first = (await read())[0];
    expect([
      first.completed_days,
      first.leaderboard_completed_days,
      first.book_count,
      first.recording_count,
      first.recording_duration_ms,
    ]).toEqual([1, 1, 1, 1, 3200n]);
    await project();
    expect((await read())[0]).toEqual(first);
    await db.checkinSubmission.update({ where: { id: submissionId }, data: { status: 'VOIDED' } });
    await db.userActivityDailyStat.update({
      where: { activityId_userId_statDate: { activityId: activityA, userId, statDate: day } },
      data: { completed: false, validSubmissionCount: 0 },
    });
    await project();
    const after = (await read())[0];
    expect([
      after.completed_days,
      after.leaderboard_completed_days,
      after.book_count,
      after.recording_count,
      after.recording_duration_ms,
    ]).toEqual([1, 0, 0, 0, 0n]);
    await db.checkinSubmission.update({ where: { id: submissionId }, data: { status: 'VALID' } });
    await db.userActivityDailyStat.update({
      where: { activityId_userId_statDate: { activityId: activityA, userId, statDate: day } },
      data: { completed: true, validSubmissionCount: 1 },
    });
    await project();
    expect((await read())[0].recording_duration_ms).toBe(3200n);
    await db.checkinSubmission.update({ where: { id: submissionId }, data: { status: 'VOIDED' } });
    await db.userActivityDailyStat.updateMany({
      where: { userId },
      data: { completed: false, validSubmissionCount: 0 },
    });
    await project();
    expect(await read()).toEqual([]);
  });

  it('counts personal and group activity days together without copying the group total', async () => {
    await db.userActivityDailyStat.updateMany({
      where: { userId },
      data: { completed: true, validSubmissionCount: 1 },
    });
    await db.checkinSubmission.update({ where: { id: submissionId }, data: { status: 'VALID' } });
    await db.$transaction((tx) => projectPersonalUser(tx, userId));
    const rows = await db.$queryRaw<
      Array<{
        completed_days: number;
        leaderboard_completed_days: number;
        book_count: number;
        recording_count: number;
        recording_duration_ms: bigint;
      }>
    >`
      SELECT completed_days,leaderboard_completed_days,book_count,recording_count,recording_duration_ms FROM user_weekly_reading_stats WHERE user_id=${userId}::uuid`;
    expect([
      rows[0].completed_days,
      rows[0].leaderboard_completed_days,
      rows[0].book_count,
      rows[0].recording_count,
      rows[0].recording_duration_ms,
    ]).toEqual([2, 1, 1, 1, 3200n]);
    const own = await new PersonalReadingService(db as unknown as PrismaService).own(
      userId,
      '2026-W47',
    );
    expect([own.completedDays, own.bookCount, own.recordingCount, own.recordingDurationMs]).toEqual(
      [2, 1, 1, '3200'],
    );
    await db.checkinSubmission.update({ where: { id: submissionId }, data: { status: 'VOIDED' } });
    await db.$transaction((tx) => projectPersonalUser(tx, userId));
    const after = await db.$queryRaw<
      Array<{ book_count: number; recording_count: number; recording_duration_ms: bigint }>
    >`
      SELECT book_count,recording_count,recording_duration_ms FROM user_weekly_reading_stats WHERE user_id=${userId}::uuid`;
    expect([after[0].book_count, after[0].recording_count, after[0].recording_duration_ms]).toEqual(
      [0, 0, 0n],
    );
  });
});
