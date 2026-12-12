require('dotenv/config');
const { randomBytes } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { dirname, join } = require('node:path');
const { PrismaClient } = require('@prisma/client');

const cli = join(dirname(require.resolve('prisma/package.json')), 'build', 'index.js');
const root = 'prisma/migrations';
const rules = `${root}/20261118140000_m12_be_04_rule_versions`;
const cascade = `${root}/20261118141000_m12_be_04_snapshot_cascade`;
const backfill = `${root}/20261118142000_m12_be_04_backfill_effective_at`;
const profile = `${root}/20261118120000_m12_be_02_profile_media`;
const mediaList = `${root}/20261118121000_m12_be_02_overview_media_list`;
const removeSingle = `${root}/20261118122000_m12_be_02_remove_single_overview`;
const plans = `${root}/20261118130000_m12_be_03_plans`;
const composite = `${root}/20261118131000_m12_be_03_composite_plan_fk`;

function prisma(args, url) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'inherit',
  });
  if (result.status !== 0) throw new Error(`Prisma failed: ${args.join(' ')}`);
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const schema = `m12verify${randomBytes(8).toString('hex')}`;
  const admin = new PrismaClient();
  const url = new URL(process.env.DATABASE_URL);
  url.searchParams.set('schema', schema);
  try {
    await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    prisma(['migrate', 'deploy'], url.toString());
    const db = new PrismaClient({ datasources: { db: { url: url.toString() } } });
    try {
      for (const folder of [cascade, rules, composite, plans, removeSingle, mediaList, profile]) {
        prisma(['db', 'execute', '--file', `prisma/rollbacks/${folder.split('/').at(-1)}.down.sql`, '--schema', 'prisma/schema.prisma'], url.toString());
      }
      const gone = await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = '${schema}' AND table_name IN ('activity_rule_versions','plan_rule_versions','plans','plan_task_changes')`);
      if (gone[0].n !== 0) throw new Error('M12 tables survived rollback');
      for (const folder of [profile, mediaList, removeSingle, plans, composite, rules, cascade, backfill]) {
        prisma(['db', 'execute', '--file', `${folder}/migration.sql`, '--schema', 'prisma/schema.prisma'], url.toString());
      }
      const restored = await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = '${schema}' AND table_name IN ('activity_rule_versions','plan_rule_versions','plans','plan_task_changes')`);
      if (restored[0].n !== 4) throw new Error('M12 tables were not restored');
      process.stdout.write('M12-BE-02/03/04 isolated-schema structural rollback and reapply verified\n');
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
