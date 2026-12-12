import 'dotenv/config';
import { Prisma, PrismaClient } from '@prisma/client';
import { projectGroupUser } from '../../src/modules/statistics/group-statistics.projector';

type Pair = { group_id: string; user_id: string };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function args(values: string[]) {
  const options: { groupId?: string; userId?: string; checkOnly: boolean } = { checkOnly: false };
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (value === '--check-only') options.checkOnly = true;
    else if (value === '--group-id' && uuid.test(values[i + 1] ?? ''))
      options.groupId = values[++i];
    else if (value === '--user-id' && uuid.test(values[i + 1] ?? '')) options.userId = values[++i];
    else
      throw new Error(
        'usage: statistics:group:rebuild -- [--group-id UUID] [--user-id UUID] [--check-only]',
      );
  }
  return options;
}

async function main() {
  const options = args(process.argv.slice(2));
  const db = new PrismaClient();
  let checked = 0;
  let repaired = 0;
  let cursor: Pair | null = null;
  try {
    for (;;) {
      const groupFilter = options.groupId
        ? Prisma.sql`AND a.group_id=${options.groupId}::uuid`
        : Prisma.empty;
      const userFilter = options.userId
        ? Prisma.sql`AND am.user_id=${options.userId}::uuid`
        : Prisma.empty;
      const after: Prisma.Sql = cursor
        ? Prisma.sql`AND (a.group_id,am.user_id)>(${cursor.group_id}::uuid,${cursor.user_id}::uuid)`
        : Prisma.empty;
      const pairs: Pair[] = await db.$queryRaw<
        Pair[]
      >`SELECT DISTINCT a.group_id,am.user_id FROM activity_members am JOIN activities a ON a.id=am.activity_id
        WHERE a.group_id IS NOT NULL AND a.type='CHECKIN' AND am.status<>'PENDING' ${groupFilter} ${userFilter} ${after}
        ORDER BY a.group_id,am.user_id LIMIT 100`;
      if (!pairs.length) break;
      for (const pair of pairs) {
        const changed = await db
          .$transaction(
            async (tx) => {
              const before = await tx.$queryRaw<
                { value: string }[]
              >`SELECT md5(COALESCE((SELECT string_agg(row_to_json(t)::text,'|' ORDER BY period)
            FROM (SELECT week_start::text AS period, completed_days,leaderboard_completed_days,book_count,recording_count,recording_duration_ms,on_time_days,first_completion_at,metric_version
              FROM user_group_weekly_stats WHERE group_id=${pair.group_id}::uuid AND user_id=${pair.user_id}::uuid) t),'') ||
            COALESCE((SELECT string_agg(row_to_json(t)::text,'|' ORDER BY period)
            FROM (SELECT stat_month::text AS period, completed_days,leaderboard_completed_days,book_count,recording_count,recording_duration_ms,on_time_days,first_completion_at,metric_version
              FROM user_group_monthly_stats WHERE group_id=${pair.group_id}::uuid AND user_id=${pair.user_id}::uuid) t),'')) AS value`;
              await projectGroupUser(tx, pair.group_id, pair.user_id);
              const after = await tx.$queryRaw<
                { value: string }[]
              >`SELECT md5(COALESCE((SELECT string_agg(row_to_json(t)::text,'|' ORDER BY period)
            FROM (SELECT week_start::text AS period, completed_days,leaderboard_completed_days,book_count,recording_count,recording_duration_ms,on_time_days,first_completion_at,metric_version
              FROM user_group_weekly_stats WHERE group_id=${pair.group_id}::uuid AND user_id=${pair.user_id}::uuid) t),'') ||
            COALESCE((SELECT string_agg(row_to_json(t)::text,'|' ORDER BY period)
            FROM (SELECT stat_month::text AS period, completed_days,leaderboard_completed_days,book_count,recording_count,recording_duration_ms,on_time_days,first_completion_at,metric_version
              FROM user_group_monthly_stats WHERE group_id=${pair.group_id}::uuid AND user_id=${pair.user_id}::uuid) t),'')) AS value`;
              if (options.checkOnly)
                throw new Error(
                  'CHECK_ONLY_ROLLBACK:' + (before[0].value !== after[0].value ? '1' : '0'),
                );
              return before[0].value !== after[0].value;
            },
            { timeout: 60_000 },
          )
          .catch((error: unknown) => {
            if (
              options.checkOnly &&
              error instanceof Error &&
              error.message.includes('CHECK_ONLY_ROLLBACK:')
            )
              return error.message.endsWith('1');
            throw error;
          });
        checked++;
        if (changed) repaired++;
      }
      cursor = pairs.at(-1)!;
    }
    process.stdout.write(
      `Group statistics checked=${checked} ${options.checkOnly ? 'drift' : 'repaired'}=${repaired}\n`,
    );
  } finally {
    await db.$disconnect();
  }
}
main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
