import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { projectPersonalUser } from '../../src/modules/statistics/personal-statistics.projector';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
class CheckOnlyRollback extends Error {
  constructor(readonly changed: boolean) {
    super('check only rollback');
  }
}
function parse(args: string[]) {
  let userId: string | undefined,
    checkOnly = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--check-only') checkOnly = true;
    else if (args[i] === '--user-id' && uuid.test(args[i + 1] ?? '')) userId = args[++i];
    else throw new Error('usage: statistics:personal:rebuild -- [--user-id UUID] [--check-only]');
  }
  return { userId, checkOnly };
}
async function fingerprint(tx: Parameters<typeof projectPersonalUser>[0], userId: string) {
  const rows = await tx.$queryRaw<Array<{ value: string }>>`
    SELECT md5(COALESCE((SELECT string_agg(row_to_json(t)::text,'|' ORDER BY period) FROM
      (SELECT week_start::text AS period,completed_days,leaderboard_completed_days,book_count,recording_count,recording_duration_ms,metric_version
       FROM user_weekly_reading_stats WHERE user_id=${userId}::uuid) t),'') ||
      COALESCE((SELECT string_agg(row_to_json(t)::text,'|' ORDER BY period) FROM
      (SELECT stat_month::text AS period,completed_days,leaderboard_completed_days,book_count,recording_count,recording_duration_ms,metric_version
       FROM user_monthly_reading_stats WHERE user_id=${userId}::uuid) t),'')) AS value`;
  return rows[0].value;
}
async function main() {
  const options = parse(process.argv.slice(2));
  const db = new PrismaClient();
  let cursor: string | null = null,
    checked = 0,
    changed = 0;
  try {
    for (;;) {
      const ids: Array<{ user_id: string }> = await db.$queryRawUnsafe(
        `SELECT user_id FROM (SELECT user_id FROM user_activity_daily_stats UNION SELECT user_id FROM checkin_submissions UNION SELECT user_id FROM user_weekly_reading_stats UNION SELECT user_id FROM user_monthly_reading_stats) u WHERE ($1::uuid IS NULL OR user_id=$1::uuid) AND ($2::uuid IS NULL OR user_id>$2::uuid) ORDER BY user_id LIMIT 100`,
        options.userId ?? null,
        cursor,
      );
      if (!ids.length) break;
      for (const row of ids) {
        const drift = await db
          .$transaction(
            async (tx) => {
              const before = await fingerprint(tx, row.user_id);
              await projectPersonalUser(tx, row.user_id);
              const after = await fingerprint(tx, row.user_id);
              if (options.checkOnly) throw new CheckOnlyRollback(before !== after);
              return before !== after;
            },
            { timeout: 60_000 },
          )
          .catch((error: unknown) => {
            if (error instanceof CheckOnlyRollback) return error.changed;
            throw error;
          });
        checked++;
        if (drift) changed++;
      }
      cursor = ids.at(-1)!.user_id;
    }
    process.stdout.write(
      `Personal reading statistics checked=${checked} ${options.checkOnly ? 'drift' : 'repaired'}=${changed}\n`,
    );
  } finally {
    await db.$disconnect();
  }
}
main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
