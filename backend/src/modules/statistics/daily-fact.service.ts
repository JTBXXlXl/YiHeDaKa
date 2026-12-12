import { Injectable } from '@nestjs/common';
import { Prisma, type Activity, type ActivityMember, type ActivityRule } from '@prisma/client';
import { activityBusinessDay } from '../makeup/makeup-date.policy';
import { onTime, requiredDay, type DailySchedule } from './daily-fact.policy';
import { CompletionFactService } from './completion-fact.service';

const DAY_MS = 86_400_000;

@Injectable()
export class DailyFactService {
  private readonly completion = new CompletionFactService();
  async sync(
    tx: Prisma.TransactionClient,
    activityId: string,
    userId: string,
    targetDate: Date,
  ): Promise<void> {
    const activity = await tx.activity.findUnique({
      where: { id: activityId },
      include: { rule: true, members: { where: { userId } } },
    });
    if (!activity?.rule || !activity.members[0] || activity.members[0].status === 'PENDING') return;
    const schedule = this.schedule(activity, activity.rule, activity.members[0]);
    const today = activityBusinessDay(new Date(), activity.timezone);
    const target = targetDate.toISOString().slice(0, 10);
    const end = target > today ? target : today;
    const begin = activityBusinessDay(schedule.joinedAt ?? schedule.startAt, schedule.timezone);
    const start =
      begin > activityBusinessDay(schedule.startAt, schedule.timezone)
        ? begin
        : activityBusinessDay(schedule.startAt, schedule.timezone);
    const missing: Array<{
      activityId: string;
      userId: string;
      statDate: Date;
      required: boolean;
    }> = [];
    for (
      let utc = Date.parse(`${start}T00:00:00.000Z`), last = Date.parse(`${end}T00:00:00.000Z`);
      utc <= last;
      utc += DAY_MS
    ) {
      const day = new Date(utc).toISOString().slice(0, 10);
      if (requiredDay(schedule, day))
        missing.push({ activityId, userId, statDate: new Date(utc), required: true });
      if (missing.length === 500) {
        await tx.userActivityDailyStat.createMany({ data: missing, skipDuplicates: true });
        missing.length = 0;
      }
    }
    if (missing.length)
      await tx.userActivityDailyStat.createMany({ data: missing, skipDuplicates: true });
    const rows = await tx.userActivityDailyStat.findMany({
      where: { activityId, userId, statDate: { lte: new Date(`${end}T00:00:00.000Z`) } },
      orderBy: { statDate: 'asc' },
    });
    const submissions = await tx.checkinSubmission.findMany({
      where: {
        activityId,
        userId,
        status: 'VALID',
        targetDate: { lte: new Date(`${end}T00:00:00.000Z`) },
      },
      include: { makeupRecord: true },
      orderBy: { submittedAt: 'asc' },
    });
    const byDay = new Map<string, typeof submissions>();
    for (const submission of submissions) {
      const key = submission.targetDate.toISOString().slice(0, 10);
      const list = byDay.get(key) ?? [];
      list.push(submission);
      byDay.set(key, list);
    }
    let streak = 0;
    let previousRequired: string | null = null;
    for (const row of rows) {
      const day = row.statDate.toISOString().slice(0, 10);
      const required = requiredDay(schedule, day);
      const valid = byDay.get(day) ?? [];
      const normal = valid.filter((item) => !item.makeupRecord);
      const source = valid.length === 0 ? 'NONE' : normal.length ? 'NORMAL' : 'MAKEUP';
      const first = valid.reduce<Date | null>(
        (value, item) => (!value || item.submittedAt < value ? item.submittedAt : value),
        null,
      );
      const last = valid.reduce<Date | null>(
        (value, item) => (!value || item.submittedAt > value ? item.submittedAt : value),
        null,
      );
      const timely = required && normal.length > 0 && onTime(schedule, day, normal[0].submittedAt);
      const restoresStreak =
        normal.length > 0 || valid.some((item) => item.makeupRecord?.countForStreak);
      if (required) {
        if (previousRequired) {
          const gap =
            (row.statDate.getTime() - Date.parse(`${previousRequired}T00:00:00.000Z`)) / DAY_MS;
          if (gap > 3660) streak = 0;
        }
        streak = valid.length && restoresStreak ? streak + 1 : 0;
        previousRequired = day;
      }
      const nextStreak = required ? streak : 0;
      if (
        row.required !== required ||
        row.completed !== valid.length > 0 ||
        row.validSubmissionCount !== valid.length ||
        row.firstSubmittedAt?.getTime() !== first?.getTime() ||
        row.lastSubmittedAt?.getTime() !== last?.getTime() ||
        row.onTime !== timely ||
        row.currentStreak !== nextStreak ||
        row.completionSource !== source ||
        row.metricVersion !== 1
      ) {
        await tx.userActivityDailyStat.update({
          where: { id: row.id },
          data: {
            required,
            completed: valid.length > 0,
            validSubmissionCount: valid.length,
            firstSubmittedAt: first,
            lastSubmittedAt: last,
            onTime: timely,
            currentStreak: nextStreak,
            completionSource: source,
            metricVersion: 1,
          },
        });
      }
    }
    await this.completion.sync(tx, activityId, userId, target);
  }

  private schedule(activity: Activity, rule: ActivityRule, member: ActivityMember): DailySchedule {
    const stoppedAt =
      activity.status === 'ENDED' || activity.status === 'ARCHIVED' ? activity.endedAt : null;
    const endAt =
      stoppedAt && (!activity.endAt || stoppedAt < activity.endAt) ? stoppedAt : activity.endAt;
    return {
      timezone: activity.timezone,
      startAt: activity.startAt,
      endAt,
      frequencyType: rule.frequencyType,
      weekdays: rule.weekdays,
      customDates: rule.customDates,
      dailyStartTime: rule.dailyStartTime,
      dailyEndTime: rule.dailyEndTime,
      joinedAt: member.joinedAt,
      leftAt: member.leftAt,
    };
  }
}
