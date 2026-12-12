import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { activityBusinessDay, parseMakeupDay } from '../makeup/makeup-date.policy';
import { requiredDay, type DailySchedule } from './daily-fact.policy';
import {
  CalendarDayStatus,
  type MonthQueryDto,
  type YearQueryDto,
  type ProgressPageDto,
} from './statistics-query.dto';

const activityInclude = {
  rule: true,
  members: {
    where: { status: { not: 'PENDING' as const } },
    include: { user: { select: { nickname: true } } },
  },
} satisfies Prisma.ActivityInclude;
type ActivityWithMembers = Prisma.ActivityGetPayload<{ include: typeof activityInclude }>;
const missing = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '活动不存在', HttpStatus.NOT_FOUND);
const dayKey = (date: Date) => date.toISOString().slice(0, 10);
const dateUtc = (day: string) => new Date(`${day}T00:00:00.000Z`);

export function schedule(
  activity: ActivityWithMembers,
  member: ActivityWithMembers['members'][number],
): DailySchedule {
  const stopped = ['ENDED', 'ARCHIVED'].includes(activity.status) ? activity.endedAt : null;
  return {
    timezone: activity.timezone,
    startAt: activity.startAt,
    endAt: stopped && (!activity.endAt || stopped < activity.endAt) ? stopped : activity.endAt,
    frequencyType: activity.rule!.frequencyType,
    weekdays: activity.rule!.weekdays,
    customDates: activity.rule!.customDates,
    dailyStartTime: activity.rule!.dailyStartTime,
    dailyEndTime: activity.rule!.dailyEndTime,
    joinedAt: member.joinedAt,
    leftAt: member.leftAt,
  };
}

function summary(
  days: Array<{ status: CalendarDayStatus; submissionCount: number; streak: number }>,
) {
  const requiredDays = days.filter((d) => d.status !== CalendarDayStatus.NO_REQUIREMENT).length;
  const completedDays = days.filter((d) => d.status === CalendarDayStatus.COMPLETED).length;
  return {
    requiredDays,
    completedDays,
    completionRate: requiredDays ? Number((completedDays / requiredDays).toFixed(4)) : 0,
    submissionCount: days.reduce((sum, d) => sum + d.submissionCount, 0),
    maxStreak: Math.max(0, ...days.map((d) => d.streak)),
  };
}

@Injectable()
export class StatisticsQueryService {
  constructor(private readonly db: PrismaService) {}

  private async ownActivities(userId: string, activityId?: string) {
    const rows = await this.db.activity.findMany({
      where: {
        ...(activityId ? { id: activityId } : {}),
        type: 'CHECKIN',
        status: { not: 'DRAFT' },
        members: { some: { userId, status: { not: 'PENDING' } } },
      },
      include: activityInclude,
    });
    if (activityId && !rows.length) throw missing();
    return rows.map((activity) => ({
      activity,
      member: activity.members.find((m) => m.userId === userId)!,
    }));
  }

  private async buildDays(userId: string, from: string, until: string, activityId?: string) {
    const selected = await this.ownActivities(userId, activityId);
    const facts = selected.length
      ? await this.db.userActivityDailyStat.findMany({
          where: {
            userId,
            activityId: { in: selected.map(({ activity }) => activity.id) },
            statDate: { gte: dateUtc(from), lt: dateUtc(until) },
          },
          select: {
            activityId: true,
            statDate: true,
            completed: true,
            validSubmissionCount: true,
            currentStreak: true,
          },
        })
      : [];
    const factsByDay = new Map(
      facts.map((fact) => [`${fact.activityId}:${dayKey(fact.statDate)}`, fact]),
    );
    const days: Array<{
      date: string;
      status: CalendarDayStatus;
      submissionCount: number;
      streak: number;
    }> = [];
    for (let time = dateUtc(from).getTime(); time < dateUtc(until).getTime(); time += 86_400_000) {
      const day = dayKey(new Date(time));
      let required = false;
      let completed = false;
      let submissionCount = 0;
      let streak = 0;
      for (const { activity, member } of selected) {
        const fact = factsByDay.get(`${activity.id}:${day}`);
        const due =
          requiredDay(schedule(activity, member), day) &&
          day <= activityBusinessDay(new Date(), activity.timezone);
        required ||= due;
        completed ||= !!fact?.completed && due;
        submissionCount += fact?.validSubmissionCount ?? 0;
        streak = Math.max(streak, fact?.currentStreak ?? 0);
      }
      days.push({
        date: day,
        status: completed
          ? CalendarDayStatus.COMPLETED
          : required
            ? CalendarDayStatus.INCOMPLETE
            : CalendarDayStatus.NO_REQUIREMENT,
        submissionCount,
        streak,
      });
    }
    return days;
  }

  async month(userId: string, query: MonthQueryDto) {
    const from = `${query.year}-${String(query.month).padStart(2, '0')}-01`;
    const until = dayKey(new Date(Date.UTC(query.year, query.month, 1)));
    const days = await this.buildDays(userId, from, until, query.activityId);
    return {
      year: query.year,
      month: query.month,
      days: days.map(({ date, status, submissionCount }) => ({ date, status, submissionCount })),
      summary: summary(days),
    };
  }

  async year(userId: string, query: YearQueryDto) {
    const days = await this.buildDays(
      userId,
      `${query.year}-01-01`,
      `${query.year + 1}-01-01`,
      query.activityId,
    );
    const months = Array.from({ length: 12 }, (_, index) => ({
      month: index + 1,
      ...summary(days.filter((d) => Number(d.date.slice(5, 7)) === index + 1)),
    }));
    return {
      year: query.year,
      months,
      summary: summary(days),
      activeMonths: months.filter((m) => m.completedDays > 0).length,
    };
  }

  async years(userId: string, activityId?: string) {
    const selected = await this.ownActivities(userId, activityId);
    const years = new Set<number>();
    for (const { activity, member } of selected) {
      const start = activityBusinessDay(
        member.joinedAt && member.joinedAt > activity.startAt ? member.joinedAt : activity.startAt,
        activity.timezone,
      );
      const stop = [activity.endAt, activity.endedAt, member.leftAt, new Date()]
        .filter((d): d is Date => !!d)
        .sort((a, b) => a.getTime() - b.getTime())[0];
      const end = activityBusinessDay(stop, activity.timezone);
      for (
        let year = Number(start.slice(0, 4));
        year <= Math.min(2100, Number(end.slice(0, 4)));
        year++
      )
        years.add(year);
    }
    return { years: [...years].sort((a, b) => b - a) };
  }

  async progress(actorId: string, activityId: string, day: string, query: ProgressPageDto) {
    parseMakeupDay(day);
    const activity = await this.db.activity.findFirst({
      where: { id: activityId, ownerId: actorId, type: 'CHECKIN', status: { not: 'DRAFT' } },
      include: activityInclude,
    });
    if (!activity?.rule) throw missing();
    const members = activity.members.filter((m) => {
      const joined = activityBusinessDay(m.joinedAt ?? activity.startAt, activity.timezone);
      const left = m.leftAt ? activityBusinessDay(m.leftAt, activity.timezone) : null;
      return joined <= day && (!left || day <= left);
    });
    members.sort((a, b) => a.userId.localeCompare(b.userId));
    const pageMembers = members.slice(
      (query.page - 1) * query.pageSize,
      query.page * query.pageSize,
    );
    const facts = pageMembers.length
      ? await this.db.userActivityDailyStat.findMany({
          where: {
            activityId,
            userId: { in: pageMembers.map((m) => m.userId) },
            statDate: dateUtc(day),
          },
        })
      : [];
    const byUser = new Map(facts.map((fact) => [fact.userId, fact]));
    return {
      date: day,
      total: members.length,
      page: query.page,
      pageSize: query.pageSize,
      items: pageMembers.map((member) => {
        const due =
          requiredDay(schedule(activity, member), day) &&
          day <= activityBusinessDay(new Date(), activity.timezone);
        const fact = byUser.get(member.userId);
        return {
          userId: member.userId,
          nickname: member.user.nickname,
          status: due
            ? fact?.completed
              ? CalendarDayStatus.COMPLETED
              : CalendarDayStatus.INCOMPLETE
            : CalendarDayStatus.NO_REQUIREMENT,
          submissionCount: fact?.validSubmissionCount ?? 0,
        };
      }),
    };
  }
}
