require('dotenv/config');
const { randomBytes, randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { dirname, join } = require('node:path');
const { PrismaClient } = require('@prisma/client');

const cli = join(dirname(require.resolve('prisma/package.json')), 'build', 'index.js');
const folder = 'prisma/migrations/20261117182000_m11_be_02_audio_preview_audit';
function prisma(args, url) {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd: process.cwd(), env: { ...process.env, DATABASE_URL: url }, stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`Prisma failed: ${args.join(' ')}`);
}
async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const schema = `groupaudioverify${randomBytes(8).toString('hex')}`;
  const admin = new PrismaClient();
  const url = new URL(process.env.DATABASE_URL);
  url.searchParams.set('schema', schema);
  try {
    await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    prisma(['migrate', 'deploy'], url.toString());
    const db = new PrismaClient({ datasources: { db: { url: url.toString() } } });
    try {
      const current = await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='${schema}' AND t.typname='GroupManagementAction' AND e.enumlabel='AUDIO_PREVIEW_GRANTED'`);
      if (current[0].n !== 1) throw new Error('audit action absent');
      const ownerId = randomUUID(), groupId = randomUUID();
      await db.user.create({ data: { id: ownerId, openid: `m11-verify-${ownerId}` } });
      await db.group.create({ data: { id: groupId, ownerId, name: '回滚保护验证' } });
      await db.groupManagementLog.create({ data: { groupId, actorId: ownerId, action: 'AUDIO_PREVIEW_GRANTED', requestId: 'verify-m11-audio' } });
      const denied = spawnSync(process.execPath, [cli,'db','execute','--file',`${folder}/rollback.sql`,'--schema','prisma/schema.prisma'], { cwd: process.cwd(), env: { ...process.env, DATABASE_URL: url.toString() }, encoding: 'utf8' });
      if (denied.status === 0) throw new Error('populated audit rollback must fail');
      await db.groupManagementLog.deleteMany({ where: { groupId } });
      await db.group.delete({ where: { id: groupId } });
      await db.user.delete({ where: { id: ownerId } });
      prisma(['db','execute','--file',`${folder}/rollback.sql`,'--schema','prisma/schema.prisma'], url.toString());
      const absent = await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='${schema}' AND t.typname='GroupManagementAction' AND e.enumlabel='AUDIO_PREVIEW_GRANTED'`);
      if (absent[0].n !== 0) throw new Error('rollback failed');
      prisma(['db','execute','--file',`${folder}/migration.sql`,'--schema','prisma/schema.prisma'], url.toString());
      const restored = await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='${schema}' AND t.typname='GroupManagementAction' AND e.enumlabel='AUDIO_PREVIEW_GRANTED'`);
      if (restored[0].n !== 1) throw new Error('reapply failed');
      process.stdout.write('M11-BE-02 isolated full migration, populated rollback refusal and rollback/reapply verified\n');
    } finally { await db.$disconnect(); }
  } finally { await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await admin.$disconnect(); }
}
main().catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
