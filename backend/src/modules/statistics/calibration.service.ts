import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { activityBusinessDay, parseMakeupDay } from '../makeup/makeup-date.policy';
import { projectActivityUser } from './aggregate.projector';
import { DailyFactService } from './daily-fact.service';

const DAY_MS = 86_400_000;
export interface CalibrationOptions {
  mode: 'DAILY' | 'MANUAL';
  activityId?: string;
  userId?: string;
  from?: string;
  to?: string;
  runKey?: string;
  now?: Date;
}
export interface CalibrationResult {
  runKey: string;
  pairsChecked: number;
  differences: number;
  repairedPairs: number;
}

function previousLocalDay(now: Date, timezone: string): string {
  const today = parseMakeupDay(activityBusinessDay(now, timezone));
  return new Date(today.getTime() - DAY_MS).toISOString().slice(0, 10);
}

function snapshot(value: unknown): string {
  return JSON.stringify(value, (key, item: unknown) =>
    key === 'id' || key === 'updatedAt' ? undefined : item,
  );
}

@Injectable()
export class StatisticsCalibrationService {
  private readonly facts = new DailyFactService();
  constructor(private readonly db: PrismaService) {}

  async calibrate(options: CalibrationOptions): Promise<CalibrationResult> {
    const now = options.now ?? new Date();
    if (options.mode === 'MANUAL') {
      if (!options.from || !options.to) throw new Error('manual calibration requires from and to');
      const from = parseMakeupDay(options.from);
      const to = parseMakeupDay(options.to);
      if (from > to || to.getTime() - from.getTime() > 366 * DAY_MS)
        throw new Error('calibration date range invalid');
    }
    const runKey =
      options.runKey ??
      (options.mode === 'DAILY'
        ? `daily:${activityBusinessDay(now, 'Asia/Shanghai')}`
        : `manual:${randomUUID()}`);
    if (!/^[A-Za-z0-9:_-]{8,120}$/.test(runKey)) throw new Error('calibration run key invalid');
    await this.db.statisticsCalibrationRun.upsert({
      where: { runKey },
      create: { runKey, mode: options.mode, status: 'RUNNING' },
      update: {
        status: 'RUNNING',
        pairsChecked: 0,
        differences: 0,
        repairedPairs: 0,
        startedAt: now,
        completedAt: null,
        errorCode: null,
      },
    });
    const result: CalibrationResult = { runKey, pairsChecked: 0, differences: 0, repairedPairs: 0 };
    try {
      const activities = await this.db.activity.findMany({
        where: {
          type: 'CHECKIN',
          ...(options.activityId ? { id: options.activityId } : {}),
          ...(options.mode === 'DAILY'
            ? {
                OR: [
                  { status: 'PUBLISHED' },
                  { status: 'ENDED', endedAt: { gte: new Date(now.getTime() - 3 * DAY_MS) } },
                ],
              }
            : { status: { in: ['PUBLISHED', 'ENDED', 'ARCHIVED'] } }),
        },
        select: { id: true, timezone: true, startAt: true, endAt: true, endedAt: true },
        orderBy: { id: 'asc' },
      });
      for (const activity of activities) {
        const from =
          options.mode === 'DAILY' ? previousLocalDay(now, activity.timezone) : options.from!;
        const localToday = activityBusinessDay(now, activity.timezone);
        const to =
          options.mode === 'DAILY' ? from : options.to! > localToday ? localToday : options.to!;
        if (from > to) continue;
        if (activityBusinessDay(activity.startAt, activity.timezone) > to) continue;
        const members = await this.db.activityMember.findMany({
          where: {
            activityId: activity.id,
            status: { not: 'PENDING' },
            ...(options.userId ? { userId: options.userId } : {}),
          },
          select: { userId: true, joinedAt: true },
          orderBy: { id: 'asc' },
        });
        for (const member of members) {
          if (member.joinedAt && activityBusinessDay(member.joinedAt, activity.timezone) > to)
            continue;
          const changed = await this.calibratePair(
            activity.id,
            member.userId,
            from,
            to,
            options.mode,
          );
          result.pairsChecked++;
          if (changed) {
            result.differences++;
            result.repairedPairs++;
          }
          if (result.pairsChecked % 100 === 0)
            await this.db.statisticsCalibrationRun.update({
              where: { runKey },
              data: {
                pairsChecked: result.pairsChecked,
                differences: result.differences,
                repairedPairs: result.repairedPairs,
              },
            });
        }
      }
      await this.db.statisticsCalibrationRun.update({
        where: { runKey },
        data: {
          status: 'COMPLETED',
          pairsChecked: result.pairsChecked,
          differences: result.differences,
          repairedPairs: result.repairedPairs,
          completedAt: new Date(),
        },
      });
      return result;
    } catch (error) {
      await this.db.statisticsCalibrationRun.update({
        where: { runKey },
        data: {
          status: 'FAILED',
          pairsChecked: result.pairsChecked,
          differences: result.differences,
          repairedPairs: result.repairedPairs,
          completedAt: new Date(),
          errorCode: error instanceof Error ? error.name.slice(0, 100) : 'UNKNOWN_ERROR',
        },
      });
      throw error;
    }
  }

  private async calibratePair(
    activityId: string,
    userId: string,
    from: string,
    to: string,
    mode: 'DAILY' | 'MANUAL',
  ): Promise<boolean> {
    const fromDate = parseMakeupDay(from);
    const toDate = parseMakeupDay(to);
    return this.db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM activities WHERE id = ${activityId}::uuid FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
        const priorDay =
          mode === 'DAILY'
            ? await tx.userActivityDailyStat.count({
                where: { activityId, userId, statDate: toDate },
              })
            : 1;
        const rawDay =
          mode === 'DAILY' && priorDay === 0
            ? await tx.checkinSubmission.count({
                where: { activityId, userId, targetDate: toDate, status: 'VALID' },
              })
            : 1;
        let aggregateDrift = false;
        if (mode === 'DAILY' && priorDay === 0 && rawDay === 0) {
          const hadActivityHistory =
            (await tx.userActivityDailyStat.count({ where: { activityId, userId } })) > 0 ||
            (await tx.userActivityMonthlyStat.count({ where: { activityId, userId } })) > 0 ||
            (await tx.userActivityYearlyStat.count({ where: { activityId, userId } })) > 0 ||
            (await tx.checkinSubmission.count({ where: { activityId, userId } })) > 0;
          const aggregateBefore = await this.readSnapshot(tx, activityId, userId, fromDate, toDate);
          await projectActivityUser(tx, activityId, userId);
          aggregateDrift =
            hadActivityHistory &&
            aggregateBefore !== (await this.readSnapshot(tx, activityId, userId, fromDate, toDate));
        }
        const before = await this.readSnapshot(tx, activityId, userId, fromDate, toDate);
        await this.facts.sync(tx, activityId, userId, toDate);
        await projectActivityUser(tx, activityId, userId);
        const after = await this.readSnapshot(tx, activityId, userId, fromDate, toDate);
        return (
          aggregateDrift ||
          (before !== after && !(mode === 'DAILY' && priorDay === 0 && rawDay === 0))
        );
      },
      { timeout: 60_000 },
    );
  }

  private async readSnapshot(
    tx: Prisma.TransactionClient,
    activityId: string,
    userId: string,
    from: Date,
    to: Date,
  ): Promise<string> {
    const daily = await tx.userActivityDailyStat.findMany({
      where: { activityId, userId, statDate: { gte: from, lte: to } },
      orderBy: { statDate: 'asc' },
    });
    const monthly = await tx.userActivityMonthlyStat.findMany({
      where: { activityId, userId },
      orderBy: { statMonth: 'asc' },
    });
    const yearly = await tx.userActivityYearlyStat.findMany({
      where: { activityId, userId },
      orderBy: { statYear: 'asc' },
    });
    const global = await tx.userGlobalStat.findUnique({ where: { userId } });
    return snapshot({ daily, monthly, yearly, global });
  }
}
