require('dotenv/config');
const { randomBytes, randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { dirname, join } = require('node:path');
const { PrismaClient } = require('@prisma/client');
const cli = join(dirname(require.resolve('prisma/package.json')), 'build', 'index.js');
const folder = 'prisma/migrations/20261117130000_m10_be_04_personal_stats';
const participationFolder = 'prisma/migrations/20261117131000_m10_be_04_global_participation';
function prisma(args, url, expectFailure = false) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: url },
    encoding: 'utf8',
  });
  if ((result.status === 0) === expectFailure)
    throw new Error(`unexpected migration result: ${args.join(' ')} ${result.stderr}`);
}
async function rejects(action, label) {
  try {
    await action();
  } catch {
    return;
  }
  throw new Error(`expected constraint rejection: ${label}`);
}
async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const schema = `personalverify${randomBytes(8).toString('hex')}`;
  const admin = new PrismaClient();
  const url = new URL(process.env.DATABASE_URL);
  url.searchParams.set('schema', schema);
  try {
    await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    prisma(['migrate', 'deploy'], url.toString());
    const db = new PrismaClient({ datasources: { db: { url: url.toString() } } });
    try {
      const userId = randomUUID();
      await db.$executeRawUnsafe(
        'INSERT INTO users(id,openid,updated_at) VALUES ($1::uuid,$2,CURRENT_TIMESTAMP)',
        userId,
        `verify-${userId}`,
      );
      await db.$executeRawUnsafe(
        `INSERT INTO user_weekly_reading_stats(user_id,week_start,completed_days,leaderboard_completed_days) VALUES ($1::uuid,'2026-11-16',1,1)`,
        userId,
      );
      await db.$executeRawUnsafe(
        `INSERT INTO user_monthly_reading_stats(user_id,stat_month,recording_duration_ms) VALUES ($1::uuid,'2026-11-01',2147483648)`,
        userId,
      );
      await rejects(
        () =>
          db.$executeRawUnsafe(
            `INSERT INTO user_weekly_reading_stats(user_id,week_start) VALUES ($1::uuid,'2026-11-16')`,
            userId,
          ),
        'unique',
      );
      await rejects(
        () =>
          db.$executeRawUnsafe(
            `INSERT INTO user_weekly_reading_stats(user_id,week_start) VALUES ($1::uuid,'2026-11-17')`,
            userId,
          ),
        'Monday',
      );
      await rejects(
        () =>
          db.$executeRawUnsafe(
            `INSERT INTO user_monthly_reading_stats(user_id,stat_month) VALUES ($1::uuid,'2026-11-02')`,
            userId,
          ),
        'month first',
      );
      await rejects(
        () =>
          db.$executeRawUnsafe(
            `UPDATE user_weekly_reading_stats SET leaderboard_completed_days=2 WHERE user_id=$1::uuid`,
            userId,
          ),
        'day bound',
      );
      prisma(
        ['db', 'execute', '--file', `${folder}/rollback.sql`, '--schema', 'prisma/schema.prisma'],
        url.toString(),
        true,
      );
      await db.$executeRawUnsafe('DELETE FROM user_weekly_reading_stats');
      await db.$executeRawUnsafe('DELETE FROM user_monthly_reading_stats');
      prisma(
        ['db', 'execute', '--file', `${folder}/rollback.sql`, '--schema', 'prisma/schema.prisma'],
        url.toString(),
      );
      prisma(
        ['db', 'execute', '--file', `${folder}/migration.sql`, '--schema', 'prisma/schema.prisma'],
        url.toString(),
      );
      const tables = await db.$queryRawUnsafe(
        `SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema=$1 AND table_name IN ('user_weekly_reading_stats','user_monthly_reading_stats')`,
        schema,
      );
      if (tables[0].n !== 2) throw new Error('reapply failed');
      await rejects(
        () =>
          db.$executeRawUnsafe(
            'INSERT INTO global_leaderboard_participation(user_id,enabled) VALUES ($1::uuid,TRUE)',
            userId,
          ),
        'opt-in timestamp',
      );
      await db.$executeRawUnsafe(
        'INSERT INTO global_leaderboard_participation(user_id,enabled,enabled_at) VALUES ($1::uuid,TRUE,CURRENT_TIMESTAMP)',
        userId,
      );
      prisma(
        [
          'db',
          'execute',
          '--file',
          `${participationFolder}/rollback.sql`,
          '--schema',
          'prisma/schema.prisma',
        ],
        url.toString(),
        true,
      );
      await db.$executeRawUnsafe('DELETE FROM global_leaderboard_participation');
      prisma(
        [
          'db',
          'execute',
          '--file',
          `${participationFolder}/rollback.sql`,
          '--schema',
          'prisma/schema.prisma',
        ],
        url.toString(),
      );
      prisma(
        [
          'db',
          'execute',
          '--file',
          `${participationFolder}/migration.sql`,
          '--schema',
          'prisma/schema.prisma',
        ],
        url.toString(),
      );
      process.stdout.write(
        'M10-BE-04 personal projection and opt-in migrations, constraints, guarded rollback and reapply verified\n',
      );
    } finally {
      await db.$disconnect();
    }
  } finally {
    await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.$disconnect();
  }
}
main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
