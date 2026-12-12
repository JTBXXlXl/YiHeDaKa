require('dotenv/config');
const { randomBytes, randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { dirname, join } = require('node:path');
const { PrismaClient } = require('@prisma/client');

const cli = join(dirname(require.resolve('prisma/package.json')), 'build', 'index.js');
const folder = 'prisma/migrations/20261117120000_m10_be_01_group_stats';
function prisma(args, url) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'inherit',
  });
  if (result.status !== 0) throw new Error(`Prisma failed: ${args.join(' ')}`);
}
async function expectReject(action, label) {
  try {
    await action();
  } catch {
    return;
  }
  throw new Error(`expected rejection: ${label}`);
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const schema = `groupstatsverify${randomBytes(8).toString('hex')}`;
  const admin = new PrismaClient();
  const url = new URL(process.env.DATABASE_URL);
  url.searchParams.set('schema', schema);
  try {
    await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    prisma(['migrate', 'deploy'], url.toString());
    const db = new PrismaClient({ datasources: { db: { url: url.toString() } } });
    try {
      const userId = randomUUID();
      const groupId = randomUUID();
      await db.$executeRawUnsafe(
        `INSERT INTO users(id,openid,updated_at) VALUES ($1::uuid,$2,CURRENT_TIMESTAMP)`,
        userId,
        `verify-${userId}`,
      );
      await db.$executeRawUnsafe(
        `INSERT INTO groups(id,owner_id,name,updated_at) VALUES ($1::uuid,$2::uuid,'verify',CURRENT_TIMESTAMP)`,
        groupId,
        userId,
      );
      await db.$executeRawUnsafe(
        `INSERT INTO user_group_weekly_stats(group_id,user_id,week_start,completed_days,leaderboard_completed_days) VALUES ($1::uuid,$2::uuid,'2026-11-16',1,1)`,
        groupId,
        userId,
      );
      await db.$executeRawUnsafe(
        `INSERT INTO user_group_monthly_stats(group_id,user_id,stat_month,recording_duration_ms) VALUES ($1::uuid,$2::uuid,'2026-11-01',2147483648)`,
        groupId,
        userId,
      );
      await expectReject(
        () =>
          db.$executeRawUnsafe(
            `INSERT INTO user_group_weekly_stats(group_id,user_id,week_start) VALUES ($1::uuid,$2::uuid,'2026-11-16')`,
            groupId,
            userId,
          ),
        'weekly unique',
      );
      await expectReject(
        () =>
          db.$executeRawUnsafe(
            `INSERT INTO user_group_weekly_stats(group_id,user_id,week_start) VALUES ($1::uuid,$2::uuid,'2026-11-17')`,
            groupId,
            userId,
          ),
        'Monday',
      );
      await expectReject(
        () =>
          db.$executeRawUnsafe(
            `INSERT INTO user_group_monthly_stats(group_id,user_id,stat_month) VALUES ($1::uuid,$2::uuid,'2026-11-02')`,
            groupId,
            userId,
          ),
        'month start',
      );
      await expectReject(
        () =>
          db.$executeRawUnsafe(
            `UPDATE user_group_weekly_stats SET leaderboard_completed_days=2 WHERE group_id=$1::uuid`,
            groupId,
          ),
        'day bound',
      );
      await expectReject(
        () =>
          db.$executeRawUnsafe(
            `UPDATE user_group_monthly_stats SET recording_duration_ms=-1 WHERE group_id=$1::uuid`,
            groupId,
          ),
        'nonnegative',
      );
      const duration = await db.$queryRawUnsafe(
        `SELECT recording_duration_ms FROM user_group_monthly_stats WHERE group_id=$1::uuid`,
        groupId,
      );
      if (duration[0].recording_duration_ms !== 2147483648n)
        throw new Error('duration must retain bigint precision');
      const down = spawnSync(
        process.execPath,
        [
          cli,
          'db',
          'execute',
          '--file',
          `${folder}/rollback.sql`,
          '--schema',
          'prisma/schema.prisma',
        ],
        {
          cwd: process.cwd(),
          env: { ...process.env, DATABASE_URL: url.toString() },
          encoding: 'utf8',
        },
      );
      if (down.status === 0) throw new Error('rollback must refuse populated projection');
      await db.$executeRawUnsafe('DELETE FROM user_group_weekly_stats');
      await db.$executeRawUnsafe('DELETE FROM user_group_monthly_stats');
      prisma(
        ['db', 'execute', '--file', `${folder}/rollback.sql`, '--schema', 'prisma/schema.prisma'],
        url.toString(),
      );
      prisma(
        ['db', 'execute', '--file', `${folder}/migration.sql`, '--schema', 'prisma/schema.prisma'],
        url.toString(),
      );
      const restored = await db.$queryRawUnsafe(
        `SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema=$1 AND table_name IN ('user_group_weekly_stats','user_group_monthly_stats')`,
        schema,
      );
      if (restored[0].n !== 2) throw new Error('reapply failed');
      process.stdout.write(
        'M10-BE-01 empty-schema migration, constraints, guarded rollback and reapply verified\n',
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
