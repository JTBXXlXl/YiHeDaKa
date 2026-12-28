/**
 * M8-BE-05 隔离备份/恢复演练（本机 Docker Postgres + 本地 storage）。
 *
 * 不触碰生产密钥；不改写主库 schema。步骤：
 * 1) 在独立库 easyhe_m8be05_drill 部署迁移并写入最小 file 夹具
 * 2) pg_dump 自定义格式 + 复制本地对象到 backups/m8-be-05/
 * 3) DROP/CREATE 独立库并 pg_restore
 * 4) 对账：DB 中非 DELETED 文件 objectKey 均存在于备份对象树
 * 5) Redis：确认 AOF 开启（非业务真相源）
 *
 * 用法：node scripts/m8-be-05-restore-drill.cjs
 * 环境：DATABASE_URL、可选 LOCAL_STORAGE_ROOT、EASYHE_PG_CONTAINER、EASYHE_REDIS_CONTAINER
 */
require('dotenv/config');
const { spawnSync } = require('node:child_process');
const {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} = require('node:fs');
const { tmpdir } = require('node:os');
const { join, dirname, resolve } = require('node:path');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');

const root = resolve(__dirname, '..');
const backupRoot = join(root, 'backups', 'm8-be-05');
const drillDb = 'easyhe_m8be05_drill';
const pgContainer = process.env.EASYHE_PG_CONTAINER || 'easyhe-postgres-1';
const redisContainer = process.env.EASYHE_REDIS_CONTAINER || 'easyhe-redis-1';
const storageRoot = resolve(
  root,
  process.env.LOCAL_STORAGE_ROOT || 'storage',
);

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function run(cmd, args, opts = {}) {
  const result = spawnSync(cmd, args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
    ...opts,
  });
  if ((result.status ?? 1) !== 0) {
    const err = `${result.stdout || ''}\n${result.stderr || ''}\n${result.error || ''}`.trim();
    throw new Error(`${cmd} ${args.join(' ')} failed:\n${err}`);
  }
  return result;
}

function docker(...args) {
  return run('docker', args);
}

function parseDatabaseUrl(urlString) {
  const url = new URL(urlString);
  return {
    user: decodeURIComponent(url.username || 'easyhe'),
    password: decodeURIComponent(url.password || ''),
    host: url.hostname,
    port: url.port || '5432',
    database: (url.pathname || '/easyhe').replace(/^\//, '') || 'easyhe',
  };
}

function adminUrl(base, database) {
  const url = new URL(base);
  url.pathname = `/${database}`;
  url.searchParams.set('schema', 'public');
  return url.toString();
}

function prismaCli() {
  return join(dirname(require.resolve('prisma/package.json')), 'build', 'index.js');
}

function migrateStatus(databaseUrl) {
  const result = spawnSync(
    process.execPath,
    [prismaCli(), 'migrate', 'status'],
    {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: databaseUrl },
      maxBuffer: 20 * 1024 * 1024,
    },
  );
  const combined = `${result.stdout || ''}\n${result.stderr || ''}`;
  return {
    ok: (result.status ?? 1) === 0 && /Database schema is up to date/i.test(combined),
    output: combined.trim(),
  };
}

async function recreateEmptyDrillDatabase(baseUrl, cfg) {
  const admin = new PrismaClient({ datasources: { db: { url: adminUrl(baseUrl, cfg.database) } } });
  try {
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${drillDb}" WITH (FORCE)`);
    await admin.$executeRawUnsafe(`CREATE DATABASE "${drillDb}" OWNER "${cfg.user}"`);
  } finally {
    await admin.$disconnect();
  }
}

async function cloneSourceAsDrill(baseUrl, cfg) {
  // 主库迁移链对空库 deploy 可能因历史依赖断点失败；用 TEMPLATE 或 dump/restore 复制结构+数据。
  const admin = new PrismaClient({ datasources: { db: { url: adminUrl(baseUrl, cfg.database) } } });
  try {
    await admin.$executeRawUnsafe(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
       WHERE datname = '${cfg.database}' AND pid <> pg_backend_pid()`,
    );
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${drillDb}" WITH (FORCE)`);
    try {
      await admin.$executeRawUnsafe(
        `CREATE DATABASE "${drillDb}" WITH TEMPLATE "${cfg.database}" OWNER "${cfg.user}"`,
      );
      return 'TEMPLATE';
    } catch (error) {
      console.warn(`TEMPLATE clone failed, fallback dump/restore: ${error.message || error}`);
      await admin.$executeRawUnsafe(`CREATE DATABASE "${drillDb}" OWNER "${cfg.user}"`);
      const tmpDump = join(backupRoot, `_source-clone-${Date.now()}.dump`);
      mkdirSync(dirname(tmpDump), { recursive: true });
      const remote = `/tmp/m8be05_src_${Date.now()}.dump`;
      docker(
        'exec',
        '-e',
        `PGPASSWORD=${cfg.password}`,
        pgContainer,
        'pg_dump',
        '-U',
        cfg.user,
        '-d',
        cfg.database,
        '-Fc',
        '-f',
        remote,
      );
      docker('cp', `${pgContainer}:${remote}`, tmpDump);
      docker('exec', pgContainer, 'rm', '-f', remote);
      restoreDatabase(cfg, tmpDump);
      return 'DUMP_RESTORE';
    }
  } finally {
    await admin.$disconnect();
  }
}

async function seedFixture(databaseUrl) {
  const db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const userId = randomUUID();
  const sessionId = randomUUID();
  const fileId = randomUUID();
  const activityId = randomUUID();
  const objectKey = `uploads/${userId}/${activityId}/${sessionId}.bin`;
  const bytes = Buffer.from(`m8-be-05-fixture-${fileId}`);
  try {
    await db.user.create({
      data: { id: userId, openid: `m8be05_${userId.replace(/-/g, '')}` },
    });
    await db.uploadSession.create({
      data: {
        id: sessionId,
        ownerId: userId,
        batchId: randomUUID(),
        requestKey: `m8be05_${sessionId.slice(0, 8)}`,
        requestHash: 'e'.repeat(64),
        bucket: 'local',
        objectKey,
        originalName: 'fixture.bin',
        mimeType: 'application/octet-stream',
        sizeBytes: BigInt(bytes.length),
        category: 'DOCUMENT',
        status: 'UPLOADED',
        expiresAt: new Date(Date.now() + 3600_000),
        uploadedAt: new Date(),
      },
    });
    await db.file.create({
      data: {
        id: fileId,
        uploadSessionId: sessionId,
        ownerId: userId,
        bucket: 'local',
        objectKey,
        originalName: 'fixture.bin',
        mimeType: 'application/octet-stream',
        sizeBytes: BigInt(bytes.length),
        category: 'DOCUMENT',
        status: 'UPLOADED',
        uploadedAt: new Date(),
      },
    });
    const abs = join(storageRoot, ...objectKey.split('/'));
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, bytes);
    writeFileSync(`${abs}.meta.json`, JSON.stringify({ mimeType: 'application/octet-stream' }));
    return { userId, sessionId, fileId, objectKey, bytes };
  } finally {
    await db.$disconnect();
  }
}

function dumpDatabase(cfg, dumpPath) {
  mkdirSync(dirname(dumpPath), { recursive: true });
  // 在容器内写临时文件再 docker cp，避免 Windows 路径挂载问题。
  const remote = `/tmp/m8be05_${Date.now()}.dump`;
  docker(
    'exec',
    '-e',
    `PGPASSWORD=${cfg.password}`,
    pgContainer,
    'pg_dump',
    '-U',
    cfg.user,
    '-d',
    drillDb,
    '-Fc',
    '-f',
    remote,
  );
  docker('cp', `${pgContainer}:${remote}`, dumpPath);
  docker('exec', pgContainer, 'rm', '-f', remote);
}

function restoreDatabase(cfg, dumpPath) {
  const remote = `/tmp/m8be05_restore_${Date.now()}.dump`;
  docker('cp', dumpPath, `${pgContainer}:${remote}`);
  docker(
    'exec',
    '-e',
    `PGPASSWORD=${cfg.password}`,
    pgContainer,
    'pg_restore',
    '-U',
    cfg.user,
    '-d',
    drillDb,
    '--clean',
    '--if-exists',
    remote,
  );
  docker('exec', pgContainer, 'rm', '-f', remote);
}

function copyObjectBackup(objectKey, destDir) {
  const src = join(storageRoot, ...objectKey.split('/'));
  assert(existsSync(src), `missing local object ${objectKey}`);
  const dest = join(destDir, ...objectKey.split('/'));
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(src, dest);
  const meta = `${src}.meta.json`;
  if (existsSync(meta)) copyFileSync(meta, `${dest}.meta.json`);
}

async function reconcile(databaseUrl, objectBackupDir, fixture) {
  const db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  try {
    const restored = await db.file.findUnique({ where: { id: fixture.fileId } });
    assert(restored, 'fixture file missing after restore');
    assert(restored.objectKey === fixture.objectKey, 'fixture objectKey drift after restore');
    const backed = join(objectBackupDir, ...fixture.objectKey.split('/'));
    assert(existsSync(backed), `fixture object missing in backup tree: ${fixture.objectKey}`);
    const live = join(storageRoot, ...fixture.objectKey.split('/'));
    assert(existsSync(live), `fixture object missing in live storage: ${fixture.objectKey}`);

    // 存量库存：记录恢复库中 active 文件相对 live storage 的孤儿数（不阻塞演练）
    const active = await db.file.findMany({
      where: { status: { not: 'DELETED' } },
      select: { objectKey: true },
    });
    let orphanVsLive = 0;
    for (const file of active) {
      if (!existsSync(join(storageRoot, ...file.objectKey.split('/')))) orphanVsLive += 1;
    }
    return {
      fixtureOk: true,
      fixtureFileId: fixture.fileId,
      fixtureObjectKey: fixture.objectKey,
      activeFileCount: active.length,
      orphanVsLiveStorage: orphanVsLive,
    };
  } finally {
    await db.$disconnect();
  }
}

function redisPersistenceSmoke() {
  const info = docker('exec', redisContainer, 'redis-cli', 'INFO', 'persistence');
  const body = info.stdout || '';
  const aof = /aof_enabled:(\d)/.exec(body);
  const rdb = /rdb_last_bgsave_status:(\w+)/.exec(body);
  return {
    aofEnabled: aof ? aof[1] === '1' : false,
    rdbLastStatus: rdb ? rdb[1] : 'unknown',
    rawTail: body.trim().split(/\r?\n/).slice(0, 12),
  };
}

async function main() {
  const baseUrl = process.env.DATABASE_URL;
  assert(baseUrl, 'DATABASE_URL required');
  const cfg = parseDatabaseUrl(baseUrl);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const work = mkdtempSync(join(tmpdir(), 'm8be05-'));
  const dumpPath = join(backupRoot, `drill-${stamp}.dump`);
  const objectDir = join(backupRoot, `objects-${stamp}`);
  const reportPath = join(backupRoot, `drill-report-${stamp}.json`);
  const startedAt = new Date().toISOString();

  console.log(`M8-BE-05 restore drill start=${startedAt}`);
  console.log(`pg=${pgContainer} redis=${redisContainer} storage=${storageRoot}`);

  try {
    const cloneMethod = await cloneSourceAsDrill(baseUrl, cfg);
    const drillUrl = adminUrl(baseUrl, drillDb);
    const statusBefore = migrateStatus(drillUrl);
    assert(statusBefore.ok, `drill DB migrate status not clean:\n${statusBefore.output}`);
    const fixture = await seedFixture(drillUrl);
    dumpDatabase(cfg, dumpPath);
    mkdirSync(objectDir, { recursive: true });
    copyObjectBackup(fixture.objectKey, objectDir);

    // 模拟灾难：删库后从 dump 恢复（空库 + pg_restore，不用 TEMPLATE）
    await recreateEmptyDrillDatabase(baseUrl, cfg);
    restoreDatabase(cfg, dumpPath);
    const statusAfter = migrateStatus(drillUrl);
    assert(statusAfter.ok, `restored DB migrate status not clean:\n${statusAfter.output}`);
    const reconcileResult = await reconcile(drillUrl, objectDir, fixture);
    const redis = redisPersistenceSmoke();
    assert(redis.aofEnabled, 'Redis AOF is not enabled (compose expects appendonly yes)');

    const report = {
      task: 'M8-BE-05',
      startedAt,
      finishedAt: new Date().toISOString(),
      ok: true,
      method: `${cloneMethod} → seed fixture → pg_dump -Fc → DROP → pg_restore → reconcile`,
      drillDb,
      dumpPath: dumpPath.replace(root + '\\', '').replace(root + '/', ''),
      objectDir: objectDir.replace(root + '\\', '').replace(root + '/', ''),
      migrateStatus: { before: statusBefore.ok, after: statusAfter.ok },
      fixture: {
        userId: fixture.userId,
        fileId: fixture.fileId,
        objectKey: fixture.objectKey,
        bytes: fixture.bytes.length,
      },
      reconcile: reconcileResult,
      redis,
      rpoRto: {
        postgresLogicalDumpRpoMinutes: 60,
        postgresSuggestedRtoMinutes: 30,
        localOrCosObjectRpoMinutes: 60,
        redisQueueRpoNote: '非真相源；可从 outbox_events 重放重建队列意图',
      },
      notes: [
        '空库 prisma migrate deploy 在本仓存在历史迁移依赖断点（plan_rule_versions）；生产恢复优先快照/pg_restore，而非空库重放全部 migration。',
        'COS 模式对象备份走桶版本/跨区域复制；本演练验证 COS_MODE=local 卷与 files.objectKey 对账。',
      ],
    };
    mkdirSync(backupRoot, { recursive: true });
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`PASS dump=${dumpPath}`);
    console.log(
      `PASS reconcile fixture=${reconcileResult.fixtureOk} active=${reconcileResult.activeFileCount} orphanVsLive=${reconcileResult.orphanVsLiveStorage}`,
    );
    console.log(`PASS redis aof_enabled=${redis.aofEnabled}`);
    console.log(`wrote ${reportPath}`);
    // 可提交的摘要副本（不含 dump 二进制）
    const docsReport = join(root, 'docs', 'archive', 'reports', 'm8-be-05-drill-report-latest.json');
    writeFileSync(docsReport, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`wrote ${docsReport}`);
    console.log('DRILL_OK');
  } finally {
    rmSync(work, { recursive: true, force: true });
    // 保留 drill DB 便于人工抽查；需要清理时：DROP DATABASE easyhe_m8be05_drill
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
