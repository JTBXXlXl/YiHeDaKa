import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { StatisticsQueryService } from '../src/modules/statistics/statistics-query.service';

describe('M5-BE-04 statistics queries against PostgreSQL', () => {
  const db = new PrismaClient();
  const queries = new StatisticsQueryService(db as unknown as PrismaService);
  const ownerId = randomUUID();
  const outsiderId = randomUUID();
  const activityId = randomUUID();
  const day = '2026-11-15';
  beforeAll(async () => {
    await db.$connect();
    await db.user.createMany({
      data: [ownerId, outsiderId].map((id) => ({ id, openid: `query-${id}` })),
    });
    await db.activity.create({
      data: {
        id: activityId,
        ownerId,
        type: 'CHECKIN',
        title: '统计查询测试',
        status: 'PUBLISHED',
        startAt: new Date('2026-11-14T00:00:00.000Z'),
        timezone: 'Asia/Shanghai',
        rule: { create: { frequencyType: 'DAILY', contentRule: {} } },
        members: {
          create: {
            userId: ownerId,
            role: 'OWNER',
            status: 'ACTIVE',
            joinedAt: new Date('2026-11-15T00:00:00.000Z'),
          },
        },
      },
    });
    await db.userActivityDailyStat.create({
      data: {
        activityId,
        userId: ownerId,
        statDate: new Date(`${day}T00:00:00.000Z`),
        required: true,
        completed: true,
        validSubmissionCount: 2,
        currentStreak: 1,
      },
    });
  });
  afterAll(async () => {
    await db.userActivityDailyStat.deleteMany({ where: { activityId } });
    await db.userActivityMonthlyStat.deleteMany({ where: { activityId } });
    await db.userActivityYearlyStat.deleteMany({ where: { activityId } });
    const userIds = [ownerId, outsiderId];
    await db.userGlobalStat.deleteMany({ where: { userId: { in: userIds } } });
    await db.userWeeklyReadingStat.deleteMany({ where: { userId: { in: userIds } } });
    await db.userMonthlyReadingStat.deleteMany({ where: { userId: { in: userIds } } });
    await db.globalLeaderboardParticipation.deleteMany({ where: { userId: { in: userIds } } });
    await db.activityMember.deleteMany({ where: { activityId } });
    await db.activityRule.deleteMany({ where: { activityId } });
    await db.activity.delete({ where: { id: activityId } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  });
  it('distinguishes no requirement, completed and missing completion, including unmaterialized days', async () => {
    const result = await queries.month(ownerId, { year: 2026, month: 11, activityId });
    expect(result.days.find((d) => d.date === '2026-11-14')?.status).toBe('NO_REQUIREMENT');
    expect(result.days.find((d) => d.date === day)).toMatchObject({
      status: 'COMPLETED',
      submissionCount: 2,
    });
    expect(result.days.find((d) => d.date === '2026-11-16')?.status).toBe('INCOMPLETE');
    expect(result.summary.completedDays).toBe(1);
    expect(result.summary.submissionCount).toBe(2);
  });
  it('returns 12 months and existing years without inventing completed months', async () => {
    const result = await queries.year(ownerId, { year: 2026, activityId });
    expect(result.months).toHaveLength(12);
    expect(result.activeMonths).toBe(1);
    expect(result.months[10].completedDays).toBe(1);
    expect(await queries.years(ownerId, activityId)).toEqual({ years: [2026] });
  });
  it('filters private activity and member progress by actor', async () => {
    await expect(
      queries.month(outsiderId, { year: 2026, month: 11, activityId }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      queries.progress(outsiderId, activityId, day, { page: 1, pageSize: 20 }),
    ).rejects.toMatchObject({ status: 404 });
    const progress = await queries.progress(ownerId, activityId, day, { page: 1, pageSize: 20 });
    expect(progress).toMatchObject({
      total: 1,
      items: [{ userId: ownerId, status: 'COMPLETED', submissionCount: 2 }],
    });
  });
});
