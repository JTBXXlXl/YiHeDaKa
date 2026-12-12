import { Prisma, type UserActivityDailyStat } from '@prisma/client';
import type { QueuedDomainEvent } from '../../infrastructure/outbox/outbox.types';
import { DailyFactService } from './daily-fact.service';
import { projectGroupUser } from './group-statistics.projector';
import { projectPersonalUser } from './personal-statistics.projector';

type Day = UserActivityDailyStat;
const dayKey = (date: Date) => date.toISOString().slice(0, 10);
const rate = (completed: number, required: number) =>
  new Prisma.Decimal(required ? Math.min(1, completed / required).toFixed(4) : '0');

export function sumMonth(rows: Day[], eligibleDays: Set<string>) {
  const requiredDays = rows.filter((row) => row.required).length;
  const completed = rows.filter((row) => row.required && row.completed);
  return {
    requiredDays,
    completedDays: completed.length,
    submissionCount: rows.reduce((sum, row) => sum + row.validSubmissionCount, 0),
    onTimeDays: rows.filter((row) => row.required && row.onTime).length,
    makeupCompletedDays: completed.filter((row) => row.completionSource === 'MAKEUP').length,
    leaderboardCompletedDays: completed.filter((row) => eligibleDays.has(dayKey(row.statDate)))
      .length,
    maxStreak: Math.max(0, ...rows.map((row) => row.currentStreak)),
    firstCompletionAt: completed.reduce<Date | null>(
      (first, row) =>
        row.firstSubmittedAt && (!first || row.firstSubmittedAt < first)
          ? row.firstSubmittedAt
          : first,
      null,
    ),
    completionRate: rate(completed.length, requiredDays),
    metricVersion: 1,
  };
}

export async function projectActivityUser(
  tx: Prisma.TransactionClient,
  activityId: string,
  userId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
  const days = await tx.userActivityDailyStat.findMany({
    where: { activityId, userId },
    orderBy: { statDate: 'asc' },
  });
  const submissions = await tx.checkinSubmission.findMany({
    where: { activityId, userId, status: 'VALID' },
    select: { targetDate: true, makeupRecord: { select: { countForLeaderboard: true } } },
  });
  const eligibleDays = new Set(
    submissions
      .filter((row) => !row.makeupRecord || row.makeupRecord.countForLeaderboard)
      .map((row) => dayKey(row.targetDate)),
  );
  const months = new Map<string, Day[]>();
  for (const day of days) {
    const key = dayKey(day.statDate).slice(0, 7);
    const list = months.get(key) ?? [];
    list.push(day);
    months.set(key, list);
  }
  const monthData = new Map<string, ReturnType<typeof sumMonth>>();
  for (const [key, rows] of months) {
    const data = sumMonth(rows, eligibleDays);
    monthData.set(key, data);
    await tx.userActivityMonthlyStat.upsert({
      where: {
        activityId_userId_statMonth: {
          activityId,
          userId,
          statMonth: new Date(`${key}-01T00:00:00.000Z`),
        },
      },
      create: { activityId, userId, statMonth: new Date(`${key}-01T00:00:00.000Z`), ...data },
      update: data,
    });
  }
  const yearKeys = new Set([...months.keys()].map((key) => Number(key.slice(0, 4))));
  for (const year of yearKeys) {
    const relevant = [...monthData.entries()]
      .filter(([key]) => Number(key.slice(0, 4)) === year)
      .map(([, value]) => value);
    const yearDays = days.filter((day) => day.statDate.getUTCFullYear() === year);
    const requiredDays = relevant.reduce((sum, row) => sum + row.requiredDays, 0);
    const completedDays = relevant.reduce((sum, row) => sum + row.completedDays, 0);
    const data = {
      requiredDays,
      completedDays,
      submissionCount: relevant.reduce((sum, row) => sum + row.submissionCount, 0),
      onTimeDays: relevant.reduce((sum, row) => sum + row.onTimeDays, 0),
      makeupCompletedDays: relevant.reduce((sum, row) => sum + row.makeupCompletedDays, 0),
      leaderboardCompletedDays: relevant.reduce(
        (sum, row) => sum + row.leaderboardCompletedDays,
        0,
      ),
      activeMonths: relevant.filter((row) => row.submissionCount > 0).length,
      maxStreak: Math.max(0, ...yearDays.map((row) => row.currentStreak)),
      completionRate: rate(completedDays, requiredDays),
      metricVersion: 1,
    };
    await tx.userActivityYearlyStat.upsert({
      where: { activityId_userId_statYear: { activityId, userId, statYear: year } },
      create: { activityId, userId, statYear: year, ...data },
      update: data,
    });
  }
  await tx.userActivityMonthlyStat.deleteMany({
    where: {
      activityId,
      userId,
      statMonth: { notIn: [...months.keys()].map((key) => new Date(`${key}-01T00:00:00.000Z`)) },
    },
  });
  await tx.userActivityYearlyStat.deleteMany({
    where: { activityId, userId, statYear: { notIn: [...yearKeys] } },
  });
  await projectGlobal(tx, userId);
  await projectPersonalUser(tx, userId);
  const activity = await tx.activity.findUnique({
    where: { id: activityId },
    select: { groupId: true, type: true },
  });
  if (activity?.groupId && activity.type === 'CHECKIN')
    await projectGroupUser(tx, activity.groupId, userId);
}

async function projectGlobal(tx: Prisma.TransactionClient, userId: string): Promise<void> {
  const rows = await tx.userActivityDailyStat.findMany({
    where: { userId },
    select: {
      activityId: true,
      statDate: true,
      required: true,
      completed: true,
      validSubmissionCount: true,
      currentStreak: true,
      activity: { select: { status: true } },
    },
    orderBy: { statDate: 'asc' },
  });
  const completed = rows.filter((row) => row.required && row.completed);
  const latestRequired = new Map<string, (typeof rows)[number]>();
  for (const row of rows)
    if (row.required && row.activity.status === 'PUBLISHED')
      latestRequired.set(row.activityId, row);
  const data = {
    totalCompletedDays: completed.length,
    totalSubmissions: rows.reduce((sum, row) => sum + row.validSubmissionCount, 0),
    currentStreak: Math.max(0, ...[...latestRequired.values()].map((row) => row.currentStreak)),
    maxStreak: Math.max(0, ...rows.map((row) => row.currentStreak)),
    firstCheckinDate: completed[0]?.statDate ?? null,
    lastCheckinDate: completed.at(-1)?.statDate ?? null,
    metricVersion: 1,
  };
  await tx.userGlobalStat.upsert({ where: { userId }, create: { userId, ...data }, update: data });
}

export async function projectStatisticsEvent(
  event: QueuedDomainEvent,
  tx: Prisma.TransactionClient,
): Promise<void> {
  if (event.eventType.startsWith('Checkin.')) {
    const submission = await tx.checkinSubmission.findUnique({
      where: { id: event.aggregateId },
      select: { activityId: true, userId: true },
    });
    if (!submission) throw new Error('statistics submission missing');
    await projectActivityUser(tx, submission.activityId, submission.userId);
    return;
  }
  if (event.eventType === 'Makeup.Completed') {
    const request = await tx.makeupRequest.findUnique({
      where: { id: event.aggregateId },
      select: { activityId: true, userId: true },
    });
    if (!request) throw new Error('statistics makeup request missing');
    await projectActivityUser(tx, request.activityId, request.userId);
    return;
  }
  if (
    event.eventType === 'Activity.MemberJoined' ||
    event.eventType === 'Activity.Published' ||
    event.eventType === 'Activity.Ended'
  ) {
    const activity = await tx.activity.findUnique({
      where: { id: event.aggregateId },
      select: {
        id: true,
        type: true,
        members: { where: { status: { not: 'PENDING' } }, select: { userId: true } },
      },
    });
    if (!activity || activity.type !== 'CHECKIN') return;
    const payload = event.payload;
    const memberId =
      event.eventType === 'Activity.MemberJoined' &&
      payload &&
      typeof payload === 'object' &&
      !Array.isArray(payload) &&
      typeof payload.userId === 'string'
        ? payload.userId
        : null;
    const members = memberId
      ? activity.members.filter((row) => row.userId === memberId)
      : activity.members;
    const facts = new DailyFactService();
    for (const member of members) {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${member.userId}::uuid FOR UPDATE`;
      await facts.sync(tx, activity.id, member.userId, new Date());
      await projectActivityUser(tx, activity.id, member.userId);
    }
  }
}
