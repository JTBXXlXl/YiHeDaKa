import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { PersonalReadingStatDto } from './personal-reading.dto';

const invalid = () =>
  new AppException(ErrorCode.VALIDATION_FAILED, '周期无效', HttpStatus.BAD_REQUEST);
export function readingPeriod(period: string): { type: 'WEEK' | 'MONTH'; start: string } {
  const week = /^(\d{4})-W(\d{2})$/.exec(period);
  if (week) {
    const year = Number(week[1]),
      number = Number(week[2]);
    if (year < 1 || number < 1 || number > 53) throw invalid();
    const jan4 = new Date(Date.UTC(year, 0, 4));
    const monday = new Date(jan4);
    monday.setUTCDate(jan4.getUTCDate() - (jan4.getUTCDay() || 7) + 1 + (number - 1) * 7);
    const thursday = new Date(monday);
    thursday.setUTCDate(monday.getUTCDate() + 3);
    if (thursday.getUTCFullYear() !== year) throw invalid();
    return { type: 'WEEK', start: monday.toISOString().slice(0, 10) };
  }
  const month = /^(\d{4})-(\d{2})$/.exec(period);
  if (!month || Number(month[1]) < 1 || Number(month[2]) < 1 || Number(month[2]) > 12)
    throw invalid();
  return { type: 'MONTH', start: `${month[1]}-${month[2]}-01` };
}

@Injectable()
export class PersonalReadingService {
  constructor(private readonly db: PrismaService) {}

  async own(userId: string, period: string): Promise<PersonalReadingStatDto> {
    const parsed = readingPeriod(period);
    const table =
      parsed.type === 'WEEK' ? 'user_weekly_reading_stats' : 'user_monthly_reading_stats';
    const column = parsed.type === 'WEEK' ? 'week_start' : 'stat_month';
    const rows = await this.db.$queryRaw<
      Array<{
        completed_days: number;
        leaderboard_completed_days: number;
        book_count: number;
        recording_count: number;
        recording_duration_ms: bigint;
        metric_version: number;
      }>
    >(
      Prisma.sql`SELECT completed_days,leaderboard_completed_days,book_count,recording_count,recording_duration_ms,metric_version
        FROM ${Prisma.raw(table)} WHERE user_id=${userId}::uuid AND ${Prisma.raw(column)}=${parsed.start}::date`,
    );
    const row = rows[0];
    return {
      periodType: parsed.type,
      period,
      metricVersion: row?.metric_version ?? 1,
      completedDays: row?.completed_days ?? 0,
      leaderboardCompletedDays: row?.leaderboard_completed_days ?? 0,
      bookCount: row?.book_count ?? 0,
      recordingCount: row?.recording_count ?? 0,
      recordingDurationMs: (row?.recording_duration_ms ?? 0n).toString(),
    };
  }
}
