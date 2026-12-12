require('dotenv/config');
const { randomBytes } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { dirname, join } = require('node:path');
const { PrismaClient } = require('@prisma/client');

const cli = join(dirname(require.resolve('prisma/package.json')), 'build', 'index.js');
const first = 'prisma/migrations/20261117180000_m9_be_05_public_books';
const second = 'prisma/migrations/20261117181000_m9_be_05_catalog_idempotency';
function prisma(args, url) {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd: process.cwd(), env: { ...process.env, DATABASE_URL: url }, stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`Prisma failed: ${args.join(' ')}`);
}
async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const schema = `publicbookverify${randomBytes(8).toString('hex')}`;
  const admin = new PrismaClient();
  const url = new URL(process.env.DATABASE_URL);
  url.searchParams.set('schema', schema);
  try {
    await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    prisma(['migrate', 'deploy'], url.toString());
    const db = new PrismaClient({ datasources: { db: { url: url.toString() } } });
    try {
      const columns = await db.$queryRawUnsafe(`SELECT column_name FROM information_schema.columns WHERE table_schema='${schema}' AND table_name='books' AND column_name IN ('visibility','review_status','reviewed_by_admin_id')`);
      if (columns.length !== 3) throw new Error('public book columns absent');
      for (const folder of [second, first]) prisma(['db','execute','--file',`${folder}/rollback.sql`,'--schema','prisma/schema.prisma'], url.toString());
      const absent = await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema='${schema}' AND table_name='books' AND column_name='visibility'`);
      if (absent[0].n !== 0) throw new Error('rollback failed');
      for (const folder of [first, second]) prisma(['db','execute','--file',`${folder}/migration.sql`,'--schema','prisma/schema.prisma'], url.toString());
      const restored = await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema='${schema}' AND table_name='books' AND column_name='visibility'`);
      if (restored[0].n !== 1) throw new Error('reapply failed');
      process.stdout.write('M9-BE-05 isolated full migration and rollback/reapply verified\n');
    } finally { await db.$disconnect(); }
  } finally {
    await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.$disconnect();
  }
}
main().catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
