import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { AvatarUrlPresenter } from '../file/avatar-url.presenter';
import { SliceLeaderboardMetric } from '../group/group-leaderboard.dto';
import {
  GlobalLeaderboardPageDto,
  GlobalLeaderboardQueryDto,
  GlobalParticipationDto,
} from './global-leaderboard.dto';
import { readingPeriod } from './personal-reading.service';

const badInput = (message: string) =>
  new AppException(ErrorCode.VALIDATION_FAILED, message, HttpStatus.BAD_REQUEST);
const metricColumn = (metric: SliceLeaderboardMetric) =>
  metric === SliceLeaderboardMetric.WEEKLY_CHECKIN ||
  metric === SliceLeaderboardMetric.MONTHLY_CHECKIN
    ? 'leaderboard_completed_days'
    : metric === SliceLeaderboardMetric.BOOK_COUNT
      ? 'book_count'
      : metric === SliceLeaderboardMetric.RECORDING_COUNT
        ? 'recording_count'
        : metric === SliceLeaderboardMetric.RECORDING_DURATION
          ? 'recording_duration_ms'
          : null;

@Injectable()
export class GlobalLeaderboardService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
    private readonly avatars: AvatarUrlPresenter,
  ) {}

  async participation(userId: string): Promise<GlobalParticipationDto> {
    const rows = await this.db.$queryRaw<
      Array<{ enabled: boolean }>
    >`SELECT enabled FROM global_leaderboard_participation WHERE user_id=${userId}::uuid`;
    return { enabled: rows[0]?.enabled ?? false };
  }

  async setParticipation(
    userId: string,
    enabled: boolean,
    requestId: string,
  ): Promise<GlobalParticipationDto> {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id=${userId}::uuid FOR UPDATE`;
      const rows = await tx.$queryRaw<
        Array<{ enabled: boolean }>
      >`SELECT enabled FROM global_leaderboard_participation WHERE user_id=${userId}::uuid`;
      if ((rows[0]?.enabled ?? false) === enabled) return { enabled };
      await tx.$executeRaw`INSERT INTO global_leaderboard_participation(user_id,enabled,enabled_at)
        VALUES (${userId}::uuid,${enabled},${enabled ? new Date() : null})
        ON CONFLICT (user_id) DO UPDATE SET enabled=EXCLUDED.enabled,enabled_at=EXCLUDED.enabled_at,updated_at=CURRENT_TIMESTAMP`;
      await this.audit.write(
        {
          actorId: userId,
          action: enabled ? 'GLOBAL_LEADERBOARD_OPTED_IN' : 'GLOBAL_LEADERBOARD_OPTED_OUT',
          targetType: 'User',
          targetId: userId,
          requestId,
        },
        tx,
      );
      return { enabled };
    });
  }

  async list(query: GlobalLeaderboardQueryDto): Promise<GlobalLeaderboardPageDto> {
    const page = query.page ?? 1,
      pageSize = query.pageSize ?? 20;
    if (
      !Number.isInteger(page) ||
      page < 1 ||
      !Number.isInteger(pageSize) ||
      pageSize < 1 ||
      pageSize > 100
    )
      throw badInput('分页参数无效');
    const period = readingPeriod(query.period);
    if (query.metric === SliceLeaderboardMetric.WEEKLY_CHECKIN && period.type !== 'WEEK')
      throw badInput('WEEKLY_CHECKIN 的 period 须为 YYYY-Www');
    if (query.metric === SliceLeaderboardMetric.MONTHLY_CHECKIN && period.type !== 'MONTH')
      throw badInput('MONTHLY_CHECKIN 的 period 须为 YYYY-MM');
    const column = metricColumn(query.metric);
    if (!column) throw badInput('metric 无效');
    const table =
      period.type === 'WEEK' ? 'user_weekly_reading_stats' : 'user_monthly_reading_stats';
    const periodColumn = period.type === 'WEEK' ? 'week_start' : 'stat_month';
    const scope = Prisma.sql`FROM ${Prisma.raw(table)} s
      JOIN global_leaderboard_participation p ON p.user_id=s.user_id AND p.enabled=TRUE
      JOIN users u ON u.id=s.user_id AND u.status='ACTIVE'
      WHERE s.${Prisma.raw(periodColumn)}=${period.start}::date AND s.${Prisma.raw(column)}>0 AND s.metric_version=1`;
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
      Prisma.sql`WITH scored AS (SELECT s.user_id,u.nickname,u.avatar_url,s.${Prisma.raw(column)} AS val ${scope}),
        ranked AS (SELECT user_id,nickname,avatar_url,val,RANK() OVER (ORDER BY val DESC) AS rank,COUNT(*) OVER (PARTITION BY val) AS ties FROM scored)
        SELECT user_id,nickname,avatar_url,val::text AS value,rank,ties FROM ranked
        ORDER BY val DESC,user_id ASC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
    );
    const avatarUrls = await this.avatars.presentMany(rows.map((row) => row.avatar_url));
    return {
      scope: 'GLOBAL',
      metric: query.metric,
      metricVersion: 1,
      periodType: period.type,
      period: query.period,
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
}
