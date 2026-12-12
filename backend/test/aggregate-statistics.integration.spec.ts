import 'dotenv/config';
import { allowContentSafety } from './content-safety.stub';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { EventHandlerRegistry } from '../src/infrastructure/outbox/event-handler.registry';
import { CheckinService } from '../src/modules/checkin/checkin.service';
import { CheckinLifecycleService } from '../src/modules/checkin/checkin-lifecycle.service';
import { FileService } from '../src/modules/file/file.service';
import { activityBusinessDay } from '../src/modules/makeup/makeup-date.policy';
import { DailyFactService } from '../src/modules/statistics/daily-fact.service';
import { StatisticsCalibrationService } from '../src/modules/statistics/calibration.service';
import { projectActivityUser } from '../src/modules/statistics/aggregate.projector';

describe('M5-BE-02 aggregate projection against PostgreSQL', () => {
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const audit = new AuditService(client);
  const outbox = new OutboxService(client);
  const files = {
    assertBindable: jest.fn(),
    assertRetainedMediaSupported: jest.fn(),
  } as unknown as FileService;
  const checkin = new CheckinService(client, files, audit, outbox, allowContentSafety);
  const createCheckin = (...args: Parameters<CheckinService['create']>) =>
    checkin.create(
      { ...args[0], title: args[0].title ?? '测试打卡' },
      args[1],
      args[2],
      args[3],
      args[4],
    );
  const lifecycle = new CheckinLifecycleService(client, files, audit, outbox, allowContentSafety);
  const handlers = new EventHandlerRegistry();
  const calibration = new StatisticsCalibrationService(client);
  const calibrationKeys: string[] = [];
  const userId = randomUUID();
  const activityId = randomUUID();

  beforeAll(async () => {
    await db.$connect();
    await db.user.create({ data: { id: userId, openid: `aggregate-${userId}` } });
    await db.activity.create({
      data: {
        id: activityId,
        ownerId: userId,
        title: '聚合测试',
        type: 'CHECKIN',
        status: 'PUBLISHED',
        timezone: 'Asia/Shanghai',
        startAt: new Date(Date.now() - 2 * 86_400_000),
        rule: {
          create: {
            frequencyType: 'DAILY',
            dailySubmissionLimit: 10,
            contentRule: {
              text: { enabled: true, required: true, maxLength: 5000 },
              image: { enabled: false, required: false, maxCount: 9 },
              file: { enabled: false, required: false, maxCount: 5 },
              location: { enabled: false, required: false, maxCount: 1 },
              minimumContentTypes: 1,
            },
          },
        },
        members: { create: { userId, role: 'OWNER', status: 'ACTIVE' } },
      },
    });
  });
  afterAll(async () => {
    await db.statisticsCalibrationRun.deleteMany({ where: { runKey: { in: calibrationKeys } } });
    const submissions = await db.checkinSubmission.findMany({
      where: { activityId },
      select: { id: true },
    });
    const eventIds = (
      await db.outboxEvent.findMany({
        where: { aggregateId: { in: [activityId, ...submissions.map((row) => row.id)] } },
        select: { id: true },
      })
    ).map((row) => row.id);
    await db.processedEvent.deleteMany({ where: { eventId: { in: eventIds } } });
    await db.outboxEvent.deleteMany({ where: { id: { in: eventIds } } });
    await db.checkinOperation.deleteMany({
      where: { submissionId: { in: submissions.map((row) => row.id) } },
    });
    await db.checkinStatusAudit.deleteMany({
      where: { submissionId: { in: submissions.map((row) => row.id) } },
    });
    await db.makeupRecord.deleteMany({
      where: { submissionId: { in: submissions.map((row) => row.id) } },
    });
    await db.makeupRequest.deleteMany({ where: { activityId } });
    await db.checkinSubmissionVersion.deleteMany({
      where: { submissionId: { in: submissions.map((row) => row.id) } },
    });
    await db.checkinSubmission.deleteMany({ where: { activityId } });
    await db.userActivityMonthlyStat.deleteMany({ where: { activityId } });
    await db.userActivityYearlyStat.deleteMany({ where: { activityId } });
    await db.userGlobalStat.deleteMany({ where: { userId } });
    await db.$executeRaw`DELETE FROM user_weekly_reading_stats WHERE user_id=${userId}::uuid`;
    await db.$executeRaw`DELETE FROM user_monthly_reading_stats WHERE user_id=${userId}::uuid`;
    await db.userActivityDailyStat.deleteMany({ where: { activityId } });
    await db.auditLog.deleteMany({ where: { actorId: userId } });
    await db.activityMember.deleteMany({ where: { activityId } });
    await db.activityRule.deleteMany({ where: { activityId } });
    await db.activity.delete({ where: { id: activityId } });
    await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  });

  async function replay(type: string, aggregateId: string) {
    const row = await db.outboxEvent.findFirstOrThrow({
      where: { eventType: type, aggregateId },
      orderBy: { createdAt: 'desc' },
    });
    const event = {
      eventId: row.id,
      aggregateType: row.aggregateType,
      aggregateId: row.aggregateId,
      eventType: row.eventType,
      version: row.version,
      payload: row.payload,
      requestId: row.requestId,
      occurredAt: row.createdAt.toISOString(),
    };
    await db.$transaction((tx) => handlers.dispatch(event, tx));
  }

  it('deduplicates completed days and reverses deleted and restored records', async () => {
    const today = activityBusinessDay(new Date(), 'Asia/Shanghai');
    const first = await createCheckin(
      { activityId, text: '第一次' },
      userId,
      `one-${randomUUID()}`,
      'one',
    );
    await replay('Checkin.Submitted', first.id);
    await replay('Checkin.Submitted', first.id);
    const month = new Date(`${today.slice(0, 7)}-01T00:00:00.000Z`);
    const initial = await db.userActivityMonthlyStat.findUniqueOrThrow({
      where: { activityId_userId_statMonth: { activityId, userId, statMonth: month } },
    });
    expect(initial).toMatchObject({
      completedDays: 1,
      submissionCount: 1,
      leaderboardCompletedDays: 1,
    });
    const yearly = await db.userActivityYearlyStat.findUniqueOrThrow({
      where: {
        activityId_userId_statYear: { activityId, userId, statYear: Number(today.slice(0, 4)) },
      },
    });
    expect(yearly).toMatchObject({
      completedDays: 1,
      submissionCount: 1,
      activeMonths: 1,
      leaderboardCompletedDays: 1,
    });
    expect(Number(initial.completionRate)).toBeGreaterThan(0);
    const second = await createCheckin(
      { activityId, text: '第二次' },
      userId,
      `two-${randomUUID()}`,
      'two',
    );
    await replay('Checkin.Submitted', second.id);
    expect(
      (
        await db.userActivityMonthlyStat.findUniqueOrThrow({
          where: { activityId_userId_statMonth: { activityId, userId, statMonth: month } },
        })
      ).completedDays,
    ).toBe(1);
    expect(
      (await db.userGlobalStat.findUniqueOrThrow({ where: { userId } })).totalSubmissions,
    ).toBe(2);
    await lifecycle.changeStatus(
      first.id,
      userId,
      `delete-one-${randomUUID()}`,
      'DELETE',
      {},
      'delete-one',
    );
    await replay('Checkin.Deleted', first.id);
    expect(
      (await db.userGlobalStat.findUniqueOrThrow({ where: { userId } })).totalSubmissions,
    ).toBe(1);
    await lifecycle.changeStatus(
      second.id,
      userId,
      `delete-two-${randomUUID()}`,
      'DELETE',
      {},
      'delete-two',
    );
    await replay('Checkin.Deleted', second.id);
    expect(
      (
        await db.userActivityMonthlyStat.findUniqueOrThrow({
          where: { activityId_userId_statMonth: { activityId, userId, statMonth: month } },
        })
      ).completedDays,
    ).toBe(0);
    await lifecycle.changeStatus(
      first.id,
      userId,
      `restore-${randomUUID()}`,
      'RESTORE',
      {},
      'restore',
    );
    await replay('Checkin.Restored', first.id);
    expect(
      (await db.userGlobalStat.findUniqueOrThrow({ where: { userId } })).totalCompletedDays,
    ).toBe(1);
    await db.userActivityMonthlyStat.update({
      where: { activityId_userId_statMonth: { activityId, userId, statMonth: month } },
      data: { completedDays: 99 },
    });
    await replay('Checkin.Restored', first.id);
    expect(
      (
        await db.userActivityMonthlyStat.findUniqueOrThrow({
          where: { activityId_userId_statMonth: { activityId, userId, statMonth: month } },
        })
      ).completedDays,
    ).toBe(1);
  });

  it('excludes default makeup from leaderboard and reverses a voided makeup', async () => {
    // 自包含且强制同月：避免「今天/昨天」跨月导致月投影断言串月（如 12-01 / 11-30）。
    // 与前置用例共享 activity/user 时，按增量断言，避免顺序污染。
    const normalDay = activityBusinessDay(new Date(Date.now() - 2 * 86_400_000), 'Asia/Shanghai');
    const target = activityBusinessDay(new Date(Date.now() - 86_400_000), 'Asia/Shanghai');
    expect(normalDay.slice(0, 7)).toBe(target.slice(0, 7));
    expect(normalDay).not.toBe(target);
    const month = new Date(`${target.slice(0, 7)}-01T00:00:00.000Z`);
    const prior = await db.userActivityMonthlyStat.findUnique({
      where: { activityId_userId_statMonth: { activityId, userId, statMonth: month } },
    });
    const priorCompleted = prior?.completedDays ?? 0;
    const priorLeaderboard = prior?.leaderboardCompletedDays ?? 0;
    const priorMakeup = prior?.makeupCompletedDays ?? 0;
    const submittedAt = new Date();
    const baseline = await db.checkinSubmission.create({
      data: {
        activityId,
        userId,
        targetDate: new Date(`${normalDay}T00:00:00.000Z`),
        submittedAt: new Date(submittedAt.getTime() - 3_600_000),
        idempotencyKey: `makeup-base-${randomUUID()}`,
        requestHash: 'c'.repeat(64),
      },
    });
    await db.$transaction(async (tx) => {
      await new DailyFactService().sync(tx, activityId, userId, baseline.targetDate);
      await projectActivityUser(tx, activityId, userId);
    });
    const request = await db.makeupRequest.create({
      data: {
        activityId,
        userId,
        targetDate: new Date(`${target}T00:00:00.000Z`),
        status: 'COMPLETED',
        expiresAt: new Date(Date.now() + 86_400_000),
        requestKey: `projection-${randomUUID()}`,
        requestHash: 'a'.repeat(64),
        ruleVersion: 1,
        countForStreak: false,
        countForLeaderboard: false,
      },
    });
    const submission = await db.checkinSubmission.create({
      data: {
        activityId,
        userId,
        targetDate: request.targetDate,
        submittedAt,
        idempotencyKey: `projection-${randomUUID()}`,
        requestHash: 'b'.repeat(64),
      },
    });
    await db.makeupRecord.create({
      data: {
        requestId: request.id,
        submissionId: submission.id,
        targetDate: request.targetDate,
        actualSubmittedAt: submittedAt,
        countForStreak: false,
        countForLeaderboard: false,
      },
    });
    await db.$transaction(async (tx) => {
      await new DailyFactService().sync(tx, activityId, userId, request.targetDate);
      await handlers.dispatch(
        {
          eventId: randomUUID(),
          aggregateType: 'MakeupRequest',
          aggregateId: request.id,
          eventType: 'Makeup.Completed',
          version: 1,
          payload: {},
          requestId: 'makeup',
          occurredAt: submittedAt.toISOString(),
        },
        tx,
      );
    });
    const stat = await db.userActivityMonthlyStat.findUniqueOrThrow({
      where: { activityId_userId_statMonth: { activityId, userId, statMonth: month } },
    });
    expect(stat.makeupCompletedDays).toBe(priorMakeup + 1);
    expect(stat.completedDays).toBe(priorCompleted + 2);
    expect(stat.leaderboardCompletedDays).toBe(priorLeaderboard + 1);
    const personalBefore = await db.$queryRaw<
      Array<{ completed_days: number; leaderboard_completed_days: number }>
    >`
      SELECT completed_days,leaderboard_completed_days FROM user_monthly_reading_stats WHERE user_id=${userId}::uuid AND stat_month=${month}::date`;
    expect([
      personalBefore[0].completed_days,
      personalBefore[0].leaderboard_completed_days,
    ]).toEqual([priorCompleted + 2, priorLeaderboard + 1]);
    await db.makeupRecord.update({
      where: { submissionId: submission.id },
      data: { countForLeaderboard: true },
    });
    await db.$transaction((tx) => projectActivityUser(tx, activityId, userId));
    const personalExplicit = await db.$queryRaw<Array<{ leaderboard_completed_days: number }>>`
      SELECT leaderboard_completed_days FROM user_monthly_reading_stats WHERE user_id=${userId}::uuid AND stat_month=${month}::date`;
    expect(personalExplicit[0].leaderboard_completed_days).toBe(priorLeaderboard + 2);
    await lifecycle.changeStatus(
      submission.id,
      userId,
      `void-${randomUUID()}`,
      'VOID',
      { reason: '作废补卡' },
      'void',
    );
    await replay('Checkin.Voided', submission.id);
    const reversed = await db.userActivityMonthlyStat.findUniqueOrThrow({
      where: { activityId_userId_statMonth: { activityId, userId, statMonth: month } },
    });
    expect(reversed.makeupCompletedDays).toBe(priorMakeup);
    expect(reversed.completedDays).toBe(priorCompleted + 1);
  });

  it('repairs deliberate daily and monthly drift within one activity/user scope', async () => {
    const today = activityBusinessDay(new Date(), 'Asia/Shanghai');
    const statDate = new Date(`${today}T00:00:00.000Z`);
    const month = new Date(`${today.slice(0, 7)}-01T00:00:00.000Z`);
    const expectedCompletedDays = await db.userActivityDailyStat.count({
      where: { activityId, userId, completed: true },
    });
    await db.userActivityDailyStat.update({
      where: { activityId_userId_statDate: { activityId, userId, statDate } },
      data: { validSubmissionCount: 9 },
    });
    await db.userActivityMonthlyStat.update({
      where: { activityId_userId_statMonth: { activityId, userId, statMonth: month } },
      data: { completedDays: 9 },
    });
    const runKey = `manual:${randomUUID()}`;
    calibrationKeys.push(runKey);
    const options = { mode: 'MANUAL' as const, activityId, userId, from: today, to: today, runKey };
    expect(await calibration.calibrate(options)).toMatchObject({
      pairsChecked: 1,
      differences: 1,
      repairedPairs: 1,
    });
    expect(
      (
        await db.userActivityDailyStat.findUniqueOrThrow({
          where: { activityId_userId_statDate: { activityId, userId, statDate } },
        })
      ).validSubmissionCount,
    ).toBe(1);
    expect(
      (
        await db.userActivityMonthlyStat.findUniqueOrThrow({
          where: { activityId_userId_statMonth: { activityId, userId, statMonth: month } },
        })
      ).completedDays,
    ).toBe(expectedCompletedDays);
    expect(
      (await db.statisticsCalibrationRun.findUniqueOrThrow({ where: { runKey } })).status,
    ).toBe('COMPLETED');
    expect(await calibration.calibrate(options)).toMatchObject({
      pairsChecked: 1,
      differences: 0,
      repairedPairs: 0,
    });
  });

  it('repairs yesterday through the daily calibration path', async () => {
    const runKey = `daily:${randomUUID()}`;
    calibrationKeys.push(runKey);
    const yesterday = activityBusinessDay(new Date(Date.now() - 86_400_000), 'Asia/Shanghai');
    const statDate = new Date(`${yesterday}T00:00:00.000Z`);
    await db.userActivityDailyStat.update({
      where: { activityId_userId_statDate: { activityId, userId, statDate } },
      data: { onTime: true },
    });
    expect(
      await calibration.calibrate({ mode: 'DAILY', activityId, userId, runKey }),
    ).toMatchObject({ pairsChecked: 1, differences: 1, repairedPairs: 1 });
    expect(
      (
        await db.userActivityDailyStat.findUniqueOrThrow({
          where: { activityId_userId_statDate: { activityId, userId, statDate } },
        })
      ).onTime,
    ).toBe(false);
  });

  it('records a failed run and safely retries the same key', async () => {
    const today = activityBusinessDay(new Date(), 'Asia/Shanghai');
    const runKey = `manual:${randomUUID()}`;
    calibrationKeys.push(runKey);
    const options = { mode: 'MANUAL' as const, activityId, userId, from: today, to: today, runKey };
    const failing = new StatisticsCalibrationService({
      statisticsCalibrationRun: db.statisticsCalibrationRun,
      activity: { findMany: () => Promise.reject(new Error('database unavailable')) },
    } as unknown as PrismaService);
    await expect(failing.calibrate(options)).rejects.toThrow('database unavailable');
    expect(
      await db.statisticsCalibrationRun.findUniqueOrThrow({ where: { runKey } }),
    ).toMatchObject({ status: 'FAILED', errorCode: 'Error' });
    expect(await calibration.calibrate(options)).toMatchObject({ pairsChecked: 1, differences: 0 });
    expect(
      (await db.statisticsCalibrationRun.findUniqueOrThrow({ where: { runKey } })).status,
    ).toBe('COMPLETED');
  });

  it('treats the first empty expected day as routine materialization', async () => {
    const blankActivityId = randomUUID();
    const runKey = `daily:${randomUUID()}`;
    calibrationKeys.push(runKey);
    await db.activity.create({
      data: {
        id: blankActivityId,
        ownerId: userId,
        title: '空白校准活动',
        type: 'CHECKIN',
        status: 'PUBLISHED',
        timezone: 'Asia/Shanghai',
        startAt: new Date(Date.now() - 2 * 86_400_000),
        rule: {
          create: {
            frequencyType: 'DAILY',
            dailySubmissionLimit: 1,
            contentRule: {
              text: { enabled: true, required: false, maxLength: 5000 },
              image: { enabled: false, required: false, maxCount: 9 },
              file: { enabled: false, required: false, maxCount: 5 },
              minimumContentTypes: 1,
            },
          },
        },
        members: { create: { userId, role: 'OWNER', status: 'ACTIVE' } },
      },
    });
    try {
      expect(
        await calibration.calibrate({ mode: 'DAILY', activityId: blankActivityId, userId, runKey }),
      ).toMatchObject({ pairsChecked: 1, differences: 0, repairedPairs: 0 });
      const yesterday = activityBusinessDay(new Date(Date.now() - 86_400_000), 'Asia/Shanghai');
      expect(
        await db.userActivityDailyStat.findUnique({
          where: {
            activityId_userId_statDate: {
              activityId: blankActivityId,
              userId,
              statDate: new Date(`${yesterday}T00:00:00.000Z`),
            },
          },
        }),
      ).toMatchObject({ required: true, completed: false });
    } finally {
      await db.userActivityMonthlyStat.deleteMany({ where: { activityId: blankActivityId } });
      await db.userActivityYearlyStat.deleteMany({ where: { activityId: blankActivityId } });
      await db.userActivityDailyStat.deleteMany({ where: { activityId: blankActivityId } });
      await db.activityMember.deleteMany({ where: { activityId: blankActivityId } });
      await db.activityRule.deleteMany({ where: { activityId: blankActivityId } });
      await db.activity.delete({ where: { id: blankActivityId } });
    }
  });

  it('does not materialize future business dates in manual calibration', async () => {
    const today = activityBusinessDay(new Date(), 'Asia/Shanghai');
    const future = new Date(Date.parse(`${today}T00:00:00.000Z`) + 86_400_000)
      .toISOString()
      .slice(0, 10);
    const runKey = `manual:${randomUUID()}`;
    calibrationKeys.push(runKey);
    expect(
      await calibration.calibrate({
        mode: 'MANUAL',
        activityId,
        userId,
        from: future,
        to: future,
        runKey,
      }),
    ).toMatchObject({ pairsChecked: 0, differences: 0 });
    expect(
      await db.userActivityDailyStat.count({
        where: { activityId, userId, statDate: new Date(`${future}T00:00:00.000Z`) },
      }),
    ).toBe(0);
  });
});
