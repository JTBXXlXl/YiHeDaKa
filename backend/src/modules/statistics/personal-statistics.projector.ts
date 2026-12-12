import { Prisma } from '@prisma/client';
import { collectUserPeriods } from './reading-period.policy';

/** Personal scope includes personal and group CHECKIN activities, never group aggregates. */
export async function projectPersonalUser(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT id FROM users WHERE id=${userId}::uuid FOR UPDATE`;
  const { weekly, monthly } = await collectUserPeriods(tx, userId);
  for (const [table, periods] of [
    ['user_weekly_reading_stats', weekly],
    ['user_monthly_reading_stats', monthly],
  ] as const) {
    const column = table === 'user_weekly_reading_stats' ? 'week_start' : 'stat_month';
    for (const [period, value] of periods) {
      await tx.$executeRaw(Prisma.sql`INSERT INTO ${Prisma.raw(table)} (user_id,${Prisma.raw(column)},completed_days,leaderboard_completed_days,book_count,recording_count,recording_duration_ms,metric_version)
        VALUES (${userId}::uuid,${period}::date,${value.completed.size},${value.eligible.size},${value.books.size},${value.audios.size},${value.duration},1)
        ON CONFLICT (user_id,${Prisma.raw(column)}) DO UPDATE SET
          completed_days=EXCLUDED.completed_days,leaderboard_completed_days=EXCLUDED.leaderboard_completed_days,
          book_count=EXCLUDED.book_count,recording_count=EXCLUDED.recording_count,
          recording_duration_ms=EXCLUDED.recording_duration_ms,metric_version=EXCLUDED.metric_version,
          updated_at=CURRENT_TIMESTAMP`);
    }
    const keys = [...periods.keys()];
    const stale = keys.length
      ? Prisma.sql`AND ${Prisma.raw(column)} NOT IN (${Prisma.join(keys.map((key) => Prisma.sql`${key}::date`))})`
      : Prisma.empty;
    await tx.$executeRaw(
      Prisma.sql`DELETE FROM ${Prisma.raw(table)} WHERE user_id=${userId}::uuid ${stale}`,
    );
  }
}
