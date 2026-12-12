require('dotenv/config');
const { randomBytes } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { dirname, join } = require('node:path');
const { PrismaClient } = require('@prisma/client');

const cli = join(dirname(require.resolve('prisma/package.json')), 'build', 'index.js');
const folder = 'prisma/migrations/20261117100000_m9_be_02_audio';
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
  const schema = `audioverify${randomBytes(8).toString('hex')}`;
  const admin = new PrismaClient();
  const url = new URL(process.env.DATABASE_URL);
  url.searchParams.set('schema', schema);
  try {
    await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    prisma(['migrate', 'deploy'], url.toString());
    const db = new PrismaClient({ datasources: { db: { url: url.toString() } } });
    try {
      const before = await db.$queryRawUnsafe(
        `SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema = '${schema}' AND table_name = 'files' AND column_name = 'audio_duration_ms'`,
      );
      if (before[0].n !== 1) throw new Error('audio migration missing');
      prisma(
        ['db', 'execute', '--file', `${folder}/rollback.sql`, '--schema', 'prisma/schema.prisma'],
        url.toString(),
      );
      const absent = await db.$queryRawUnsafe(
        `SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema = '${schema}' AND table_name = 'files' AND column_name = 'audio_duration_ms'`,
      );
      if (absent[0].n !== 0) throw new Error('audio rollback failed');
      prisma(
        ['db', 'execute', '--file', `${folder}/migration.sql`, '--schema', 'prisma/schema.prisma'],
        url.toString(),
      );
      const restored = await db.$queryRawUnsafe(
        `SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema = '${schema}' AND table_name = 'files' AND column_name = 'audio_duration_ms'`,
      );
      if (restored[0].n !== 1) throw new Error('audio reapply failed');
      process.stdout.write('M9-BE-02 empty-schema migration, rollback and reapply verified\n');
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
