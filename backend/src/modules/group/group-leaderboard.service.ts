import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ActivityType,
  GroupMemberStatus,
  GroupStatus,
  Prisma,
  SubmissionStatus,
} from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { AvatarUrlPresenter } from '../file/avatar-url.presenter';
import {
  GroupLeaderboardPageDto,
  GroupLeaderboardQueryDto,
  SliceLeaderboardMetric,
} from './group-leaderboard.dto';

const METRIC_VERSION = 1;
const notFound = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '资源不存在', HttpStatus.NOT_FOUND);
const forbidden = () =>
  new AppException(ErrorCode.FORBIDDEN, '仅群成员可查看排行榜', HttpStatus.FORBIDDEN);
const badPeriod = (message: string) =>
  new AppException(ErrorCode.VALIDATION_FAILED, message, HttpStatus.BAD_REQUEST);

const dayKey = (date: Date) => date.toISOString().slice(0, 10);
function isoWeekRange(period: string): { start: Date; end: Date; label: string } {
  const match = /^(\d{4})-W(\d{2})$/.exec(period);
  if (!match) throw badPeriod('周周期格式须为 YYYY-Www');
  const year = Number(match[1]),
    week = Number(match[2]);
  if (year < 1 || week < 1 || week > 53) throw badPeriod('周序号无效');
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const monday = new Date(jan4);
  monday.setUTCDate(jan4.getUTCDate() - (jan4.getUTCDay() || 7) + 1 + (week - 1) * 7);
  const thursday = new Date(monday);
  thursday.setUTCDate(monday.getUTCDate() + 3);
  if (thursday.getUTCFullYear() !== year) throw badPeriod('周序号无效');
  const end = new Date(monday);
  end.setUTCDate(monday.getUTCDate() + 6);
  end.setUTCHours(23, 59, 59, 999);
  return { start: monday, end, label: `${year}年第${week}周` };
}
function monthRange(period: string): { start: Date; end: Date; label: string } {
  const match = /^(\d{4})-(\d{2})$/.exec(period);
  if (!match) throw badPeriod('月周期格式须为 YYYY-MM');
  const year = Number(match[1]),
    month = Number(match[2]);
  if (year < 1 || month < 1 || month > 12) throw badPeriod('月份无效');
  return {
    start: new Date(Date.UTC(year, month - 1, 1)),
    end: new Date(Date.UTC(year, month, 0, 23, 59, 59, 999)),
    label: `${year}年${month}月`,
  };
}

@Injectable()
export class GroupLeaderboardService {
  constructor(
    private readonly db: PrismaService,
    private readonly avatars: AvatarUrlPresenter,
  ) {}

  async list(
    requesterId: string,
    groupId: string,
    query: GroupLeaderboardQueryDto,
  ): Promise<GroupLeaderboardPageDto> {
    const page = query.page ?? 1,
      pageSize = query.pageSize ?? 20;
    if (
      !Number.isInteger(page) ||
      page < 1 ||
      !Number.isInteger(pageSize) ||
      pageSize < 1 ||
      pageSize > 100
    )
      throw badPeriod('分页参数无效');
    const group = await this.db.group.findUnique({ where: { id: groupId } });
    if (!group) throw notFound();
    if (group.status === GroupStatus.DISSOLVED) throw forbidden();
    const member = await this.db.groupMember.findUnique({
      where: { groupId_userId: { groupId, userId: requesterId } },
    });
    if (!member || member.status !== GroupMemberStatus.ACTIVE) throw forbidden();

    const periodType = query.period.includes('-W') ? 'WEEK' : 'MONTH';
    if (query.metric === SliceLeaderboardMetric.WEEKLY_CHECKIN && periodType !== 'WEEK')
      throw badPeriod('WEEKLY_CHECKIN 的 period 须为 YYYY-Www');
    if (query.metric === SliceLeaderboardMetric.MONTHLY_CHECKIN && periodType !== 'MONTH')
      throw badPeriod('MONTHLY_CHECKIN 的 period 须为 YYYY-MM');
    const range = periodType === 'WEEK' ? isoWeekRange(query.period) : monthRange(query.period);
    if (
      query.metric === SliceLeaderboardMetric.WEEKLY_CHECKIN ||
      query.metric === SliceLeaderboardMetric.MONTHLY_CHECKIN
    )
      return this.listCompletedDays(groupId, query, periodType, range, page, pageSize);
    const table = periodType === 'WEEK' ? 'user_group_weekly_stats' : 'user_group_monthly_stats';
    const periodColumn = periodType === 'WEEK' ? 'week_start' : 'stat_month';
    const valueColumn =
      query.metric === SliceLeaderboardMetric.BOOK_COUNT
        ? 'book_count'
        : query.metric === SliceLeaderboardMetric.RECORDING_COUNT
          ? 'recording_count'
          : query.metric === SliceLeaderboardMetric.RECORDING_DURATION
            ? 'recording_duration_ms'
            : null;
    if (!valueColumn) throw badPeriod('metric 无效');
    const periodDate = range.start.toISOString().slice(0, 10);
    const scope = Prisma.sql`FROM ${Prisma.raw(table)} s JOIN group_members gm ON gm.group_id=s.group_id AND gm.user_id=s.user_id AND gm.status='ACTIVE'
      WHERE s.group_id=${groupId}::uuid AND s.${Prisma.raw(periodColumn)}=${periodDate}::date AND s.${Prisma.raw(valueColumn)}>0`;
    const counts = await this.db.$queryRaw<Array<{ total: number }>>(
      Prisma.sql`SELECT COUNT(*)::int AS total ${scope}`,
    );
    const rows = await this.db.$queryRaw<
      Array<{
        user_id: string;
        nickname: string | null;
        avatar_url: string | null;
        value: string;
        rank: bigint;
        ties: bigint;
      }>
    >(
      Prisma.sql`WITH scored AS (SELECT s.user_id,s.${Prisma.raw(valueColumn)} AS val ${scope}),
        ranked AS (SELECT user_id,val,RANK() OVER (ORDER BY val DESC) AS rank,COUNT(*) OVER (PARTITION BY val) AS ties FROM scored)
        SELECT r.user_id,u.nickname,u.avatar_url,r.val::text AS value,r.rank,r.ties
        FROM ranked r JOIN users u ON u.id=r.user_id
        ORDER BY r.val DESC,r.user_id ASC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
    );
    const avatarUrls = await this.avatars.presentMany(rows.map((row) => row.avatar_url));
    return {
      metric: query.metric,
      metricVersion: METRIC_VERSION,
      periodType,
      period: query.period,
      periodLabel: range.label,
      items: rows.map((row, index) => ({
        rank: Number(row.rank),
        userId: row.user_id,
        nickname: row.nickname,
        avatarUrl: avatarUrls[index] ?? null,
        value:
          query.metric === SliceLeaderboardMetric.RECORDING_DURATION
            ? row.value
            : Number(row.value),
        secondaryValue: null,
        tied: Number(row.ties) > 1,
      })),
      total: counts[0]?.total ?? 0,
      page,
      pageSize,
    };
  }

  /** Preserve the slice's immediate completed-day response while the new metrics read projections. */
  private async listCompletedDays(
    groupId: string,
    query: GroupLeaderboardQueryDto,
    periodType: 'WEEK' | 'MONTH',
    range: { start: Date; end: Date; label: string },
    page: number,
    pageSize: number,
  ): Promise<GroupLeaderboardPageDto> {
    const activities = await this.db.activity.findMany({
      where: { groupId, type: ActivityType.CHECKIN },
      select: { id: true },
    });
    const activityIds = activities.map((row) => row.id);
    const empty = {
      metric: query.metric,
      metricVersion: METRIC_VERSION,
      periodType,
      period: query.period,
      periodLabel: range.label,
      items: [],
      total: 0,
      page,
      pageSize,
    };
    if (!activityIds.length) return empty;
    const [members, days, submissions] = await Promise.all([
      this.db.groupMember.findMany({
        where: { groupId, status: GroupMemberStatus.ACTIVE },
        select: { userId: true },
      }),
      this.db.userActivityDailyStat.findMany({
        where: {
          activityId: { in: activityIds },
          required: true,
          completed: true,
          statDate: { gte: range.start, lte: range.end },
        },
        select: { activityId: true, userId: true, statDate: true },
      }),
      this.db.checkinSubmission.findMany({
        where: {
          activityId: { in: activityIds },
          status: SubmissionStatus.VALID,
          targetDate: { gte: range.start, lte: range.end },
        },
        select: {
          activityId: true,
          userId: true,
          targetDate: true,
          makeupRecord: { select: { countForLeaderboard: true } },
        },
      }),
    ]);
    const active = new Set(members.map((row) => row.userId));
    const eligible = new Set(
      submissions
        .filter(
          (row) =>
            active.has(row.userId) && (!row.makeupRecord || row.makeupRecord.countForLeaderboard),
        )
        .map((row) => `${row.userId}|${row.activityId}|${dayKey(row.targetDate)}`),
    );
    const byUser = new Map<string, Set<string>>();
    for (const row of days) {
      if (
        !active.has(row.userId) ||
        !eligible.has(`${row.userId}|${row.activityId}|${dayKey(row.statDate)}`)
      )
        continue;
      const dates = byUser.get(row.userId) ?? new Set<string>();
      dates.add(dayKey(row.statDate));
      byUser.set(row.userId, dates);
    }
    const scored = [...byUser]
      .map(([userId, dates]) => ({ userId, value: dates.size }))
      .filter((row) => row.value > 0)
      .sort((a, b) => b.value - a.value || a.userId.localeCompare(b.userId));
    const valueCounts = new Map<number, number>();
    for (const row of scored) valueCounts.set(row.value, (valueCounts.get(row.value) ?? 0) + 1);
    let rank = 1;
    const ranked = scored.map((row, index) => {
      if (index > 0 && row.value < scored[index - 1].value) rank = index + 1;
      return { ...row, rank, tied: (valueCounts.get(row.value) ?? 0) > 1 };
    });
    const slice = ranked.slice((page - 1) * pageSize, page * pageSize);
    const users = slice.length
      ? await this.db.user.findMany({
          where: { id: { in: slice.map((row) => row.userId) } },
          select: { id: true, nickname: true, avatarUrl: true },
        })
      : [];
    const userMap = new Map(users.map((row) => [row.id, row]));
    const avatarUrls = await this.avatars.presentMany(
      slice.map((row) => userMap.get(row.userId)?.avatarUrl ?? null),
    );
    return {
      ...empty,
      total: ranked.length,
      items: slice.map((row, index) => ({
        rank: row.rank,
        userId: row.userId,
        nickname: userMap.get(row.userId)?.nickname ?? null,
        avatarUrl: avatarUrls[index] ?? null,
        value: row.value,
        secondaryValue: null,
        tied: row.tied,
      })),
    };
  }
}
