require('dotenv/config');
const { createHash, randomBytes } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { PrismaClient } = require('@prisma/client');

const prismaCli = join(dirname(require.resolve('prisma/package.json')), 'build', 'index.js');
function runPrisma(args, url) {
  const result = spawnSync(process.execPath, [prismaCli, ...args], {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'inherit',
  });
  if (result.status !== 0) throw new Error(`Prisma command failed: ${args.join(' ')}`);
}

async function main() {
  const baseUrl = process.env.DATABASE_URL;
  if (!baseUrl) throw new Error('DATABASE_URL is required');
  const schema = `exportverify${randomBytes(8).toString('hex')}`;
  if (!/^exportverify[0-9a-f]{16}$/.test(schema)) throw new Error('invalid schema');
  const admin = new PrismaClient();
  let created = false;
  try {
    const applied = await admin.$queryRawUnsafe(
      'SELECT migration_name, checksum FROM "_prisma_migrations" WHERE migration_name LIKE \'2026111628000%\'',
    );
    for (const row of applied) {
      const path = join(process.cwd(), 'prisma', 'migrations', row.migration_name, 'migration.sql');
      const checksum = createHash('sha256').update(readFileSync(path)).digest('hex');
      if (checksum !== row.checksum)
        throw new Error(`applied migration checksum drift: ${row.migration_name}`);
    }
    await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    created = true;
    const url = new URL(baseUrl);
    url.searchParams.set('schema', schema);
    runPrisma(['migrate', 'deploy'], url.toString());
    const verify = new PrismaClient({ datasources: { db: { url: url.toString() } } });
    try {
      const rows = await verify.$queryRawUnsafe(
        `SELECT count(*)::int AS count FROM "${schema}"."_prisma_migrations" WHERE finished_at IS NOT NULL`,
      );
      const exports = await verify.$queryRawUnsafe(
        `SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema = '${schema}' AND table_name = 'export_jobs'`,
      );
      if (rows[0].count < 32 || exports[0].count !== 1)
        throw new Error('export migration missing in empty schema');
      process.stdout.write(
        `empty schema migration verified: ${rows[0].count} migrations, export_jobs present\n`,
      );
      runPrisma(
        [
          'db',
          'execute',
          '--file',
          'prisma/rollbacks/20261116280002_m5_be_06_export_scope.down.sql',
          '--schema',
          'prisma/schema.prisma',
        ],
        url.toString(),
      );
      runPrisma(
        [
          'db',
          'execute',
          '--file',
          'prisma/rollbacks/20261116280001_m5_be_06_export_constraints.down.sql',
          '--schema',
          'prisma/schema.prisma',
        ],
        url.toString(),
      );
      runPrisma(
        [
          'db',
          'execute',
          '--file',
          'prisma/rollbacks/20261116280000_m5_be_06_exports.down.sql',
          '--schema',
          'prisma/schema.prisma',
        ],
        url.toString(),
      );
      const absent = await verify.$queryRawUnsafe(
        `SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema = '${schema}' AND table_name = 'export_jobs'`,
      );
      if (absent[0].count !== 0) throw new Error('export rollback did not remove table');
      runPrisma(
        [
          'db',
          'execute',
          '--file',
          'prisma/migrations/20261116280000_m5_be_06_exports/migration.sql',
          '--schema',
          'prisma/schema.prisma',
        ],
        url.toString(),
      );
      runPrisma(
        [
          'db',
          'execute',
          '--file',
          'prisma/migrations/20261116280001_m5_be_06_export_constraints/migration.sql',
          '--schema',
          'prisma/schema.prisma',
        ],
        url.toString(),
      );
      runPrisma(
        [
          'db',
          'execute',
          '--file',
          'prisma/migrations/20261116280002_m5_be_06_export_scope/migration.sql',
          '--schema',
          'prisma/schema.prisma',
        ],
        url.toString(),
      );
      const restored = await verify.$queryRawUnsafe(
        `SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema = '${schema}' AND table_name = 'export_jobs'`,
      );
      if (restored[0].count !== 1) throw new Error('export migration did not restore table');
      process.stdout.write('export rollback and reapply verified\n');
    } finally {
      await verify.$disconnect();
    }
  } finally {
    if (created) await admin.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
    await admin.$disconnect();
  }
}
main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
