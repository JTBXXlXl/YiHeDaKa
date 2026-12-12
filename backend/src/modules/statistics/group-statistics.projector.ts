import { Prisma } from '@prisma/client';
import { collectUserPeriods } from './reading-period.policy';

/** Recompute group rows from the shared M10 reading formula and current source records. */
export async function projectGroupUser(
  tx: Prisma.TransactionClient,
  groupId: string,
  userId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT id FROM users WHERE id=${userId}::uuid FOR UPDATE`;
  const { weekly, monthly } = await collectUserPeriods(tx, userId, groupId);
  for (const [table, periods] of [
    ['user_group_weekly_stats', weekly],
    ['user_group_monthly_stats', monthly],
  ] as const) {
    const column = table === 'user_group_weekly_stats' ? 'week_start' : 'stat_month';
    for (const [period, value] of periods) {
      await tx.$executeRaw(Prisma.sql`INSERT INTO ${Prisma.raw(table)} (group_id,user_id,${Prisma.raw(column)},completed_days,leaderboard_completed_days,book_count,recording_count,recording_duration_ms,on_time_days,first_completion_at,metric_version)
        VALUES (${groupId}::uuid,${userId}::uuid,${period}::date,${value.completed.size},${value.eligible.size},${value.books.size},${value.audios.size},${value.duration},${value.onTime.size},${value.first},1)
        ON CONFLICT (group_id,user_id,${Prisma.raw(column)}) DO UPDATE SET
          completed_days=EXCLUDED.completed_days,leaderboard_completed_days=EXCLUDED.leaderboard_completed_days,
          book_count=EXCLUDED.book_count,recording_count=EXCLUDED.recording_count,
          recording_duration_ms=EXCLUDED.recording_duration_ms,on_time_days=EXCLUDED.on_time_days,
          first_completion_at=EXCLUDED.first_completion_at,metric_version=EXCLUDED.metric_version,
          updated_at=CURRENT_TIMESTAMP`);
    }
    const keys = [...periods.keys()];
    const stale = keys.length
      ? Prisma.sql`AND ${Prisma.raw(column)} NOT IN (${Prisma.join(keys.map((key) => Prisma.sql`${key}::date`))})`
      : Prisma.empty;
    await tx.$executeRaw(
      Prisma.sql`DELETE FROM ${Prisma.raw(table)} WHERE group_id=${groupId}::uuid AND user_id=${userId}::uuid ${stale}`,
    );
  }
}
