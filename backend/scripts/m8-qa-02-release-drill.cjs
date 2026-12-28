/**
 * M8-QA-02 发布演练（本机隔离库 + 现网烟测）。
 *
 * 覆盖：新环境部署 → 迁移 → 种子 → 烟测 → 告警库存 → 备份 →
 * 模拟坏变更 → 回滚恢复 → 再发布烟测。
 *
 * 用法：npm run integrate:m8-qa-02
 * 证据：docs/archive/reports/m8-qa-02-release-drill-latest.json
 *
 * 非目标：云上滚动、真实 COS、M8-FE-01 真机、正式 Accepted。
 */
require('dotenv/config');
const { spawnSync } = require('node:child_process');
const { mkdirSync, writeFileSync } = require('node:fs');
const { dirname, join, resolve } = require('node:path');
const { PrismaClient } = require('@prisma/client');

const root = resolve(__dirname, '..');
const backupRoot = join(root, 'backups', 'm8-qa-02');
const reportPath = join(root, 'docs', 'archive', 'reports', 'm8-qa-02-release-drill-latest.json');
const drillDb = 'easyhe_m8qa02_drill';
const pgContainer = process.env.EASYHE_PG_CONTAINER || 'easyhe-postgres-1';
const redisContainer = process.env.EASYHE_REDIS_CONTAINER || 'easyhe-redis-1';
const apiBase = (process.env.EASYHE_API || 'http://127.0.0.1:3000/api/v1').replace(
  /\/$/,
  '',
);
const SEED_OPENID = 'easyhe_development_user';
const BROKEN_NICK = 'M8QA02_BROKEN_RELEASE';
const GOOD_NICK = 'EasyHe 开发示例用户';

const timeline = [];
const issues = [];

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function mark(phase, status, detail) {
  const entry = {
    at: new Date().toISOString(),
    phase,
    status,
    detail: detail ?? null,
  };
  timeline.push(entry);
  const icon = status === 'PASS' ? 'PASS' : status === 'FAIL' ? 'FAIL' : 'INFO';
  console.log(
    `${icon}  [${phase}] ${typeof detail === 'string' ? detail : status}`,
  );
  return entry;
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
    output: combined.trim().slice(0, 800),
  };
}

async function cloneSourceAsDrill(baseUrl, cfg) {
  // 空库 migrate deploy 存在历史依赖断点；新环境用快照基线 + 前向 migrate（对齐 M8-BE-05）。
  // 默认 dump/restore，避免 TEMPLATE 所需的 pg_terminate 打断现网 API 连接。
  // 可选：EASYHE_M8QA02_TEMPLATE=1 走 TEMPLATE（会短暂断开主库会话）。
  const admin = new PrismaClient({
    datasources: { db: { url: adminUrl(baseUrl, cfg.database) } },
  });
  try {
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${drillDb}" WITH (FORCE)`);

    if (process.env.EASYHE_M8QA02_TEMPLATE === '1') {
      await admin.$executeRawUnsafe(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
         WHERE datname = '${cfg.database}' AND pid <> pg_backend_pid()`,
      );
      await admin.$executeRawUnsafe(
        `CREATE DATABASE "${drillDb}" WITH TEMPLATE "${cfg.database}" OWNER "${cfg.user}"`,
      );
      issues.push({
        severity: 'WARN',
        note: 'TEMPLATE 模式已终止主库其它会话；烟测含重试等待 API 恢复',
      });
      return 'TEMPLATE';
    }

    await admin.$executeRawUnsafe(`CREATE DATABASE "${drillDb}" OWNER "${cfg.user}"`);
    const tmpDump = join(backupRoot, `_source-clone-${Date.now()}.dump`);
    mkdirSync(dirname(tmpDump), { recursive: true });
    const remote = `/tmp/m8qa02_src_${Date.now()}.dump`;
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
  } finally {
    await admin.$disconnect();
  }
}

function dumpDatabase(cfg, dumpPath) {
  mkdirSync(dirname(dumpPath), { recursive: true });
  const remote = `/tmp/m8qa02_${Date.now()}.dump`;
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
  const remote = `/tmp/m8qa02_restore_${Date.now()}.dump`;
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

async function dropAndRecreateEmpty(baseUrl, cfg) {
  const admin = new PrismaClient({
    datasources: { db: { url: adminUrl(baseUrl, cfg.database) } },
  });
  try {
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${drillDb}" WITH (FORCE)`);
    await admin.$executeRawUnsafe(`CREATE DATABASE "${drillDb}" OWNER "${cfg.user}"`);
  } finally {
    await admin.$disconnect();
  }
}

function runSeed(databaseUrl) {
  const tsxCli = require.resolve('tsx/cli');
  const result = spawnSync(
    process.execPath,
    [tsxCli, join(root, 'prisma', 'seed.ts')],
    {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: databaseUrl },
      maxBuffer: 10 * 1024 * 1024,
    },
  );
  if ((result.status ?? 1) !== 0) {
    throw new Error(
      `seed failed:\n${(result.stdout || '') + (result.stderr || '')}`.trim(),
    );
  }
  return (result.stdout || result.stderr || '').trim().slice(0, 200);
}

async function fetchJson(url) {
  try {
    const response = await fetch(url);
    const json = await response.json().catch(() => ({}));
    return { status: response.status, json, error: null };
  } catch (error) {
    return {
      status: 0,
      json: {},
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

async function smokeApiAndWorker(options = {}) {
  const retries = options.retries ?? 8;
  const delayMs = options.delayMs ?? 1500;
  let lastRows = [];

  for (let attempt = 1; attempt <= retries; attempt += 1) {
    const rows = [];
    const compose = spawnSync('docker', ['compose', 'config', '--quiet'], {
      cwd: root,
      encoding: 'utf8',
    });
    rows.push({
      name: 'docker_compose_config',
      ok: (compose.status ?? 1) === 0,
    });

    const live = await fetchJson(`${apiBase}/health/live`);
    rows.push({
      name: 'api_health_live',
      ok: live.status === 200 && (live.json.code === 'OK' || live.json.data?.status === 'ok'),
      detail: live.error || `HTTP ${live.status}`,
    });

    const ready = await fetchJson(`${apiBase}/health/ready`);
    rows.push({
      name: 'api_health_ready',
      ok:
        ready.status === 200 &&
        (ready.json.code === 'OK' || ready.json.data?.status === 'ready') &&
        ready.json.data?.dependencies?.postgres === 'up' &&
        ready.json.data?.dependencies?.redis === 'up',
      detail:
        ready.error ||
        `deps=${JSON.stringify(ready.json.data?.dependencies || {})}`,
    });

    const worker = spawnSync(
      process.execPath,
      [join(root, 'scripts', 'worker-healthcheck.cjs')],
      { cwd: root, encoding: 'utf8', env: process.env },
    );
    rows.push({
      name: 'worker_dependency_ping',
      ok: (worker.status ?? 1) === 0 && /WORKER_READY/.test(worker.stdout || ''),
      detail: (worker.stdout || worker.stderr || '').trim().slice(0, 120),
    });

    lastRows = rows;
    if (rows.every((r) => r.ok)) {
      if (attempt > 1) {
        issues.push({
          severity: 'INFO',
          note: `smoke recovered after retry; attempt=${attempt}`,
        });
      }
      return rows;
    }
    if (attempt < retries) await sleep(delayMs);
  }

  return lastRows;
}

async function alertInventory(databaseUrl) {
  const prisma = new PrismaClient({
    datasources: { db: { url: databaseUrl } },
  });
  try {
    const outbox = await prisma.$queryRaw`
      SELECT status::text AS status, count(*)::int AS total,
             min(created_at) AS oldest
      FROM outbox_events
      WHERE status IN ('PENDING','DISPATCHING','FAILED','DEAD_LETTER')
      GROUP BY status
      ORDER BY status`;
    const fileDeletion = await prisma.$queryRaw`
      SELECT status::text AS status, count(*)::int AS total,
             min(created_at) AS oldest
      FROM file_deletion_jobs
      WHERE status IN ('PENDING','FAILED','RUNNING','DEAD_LETTER')
      GROUP BY status
      ORDER BY status`;
    const exports = await prisma.$queryRaw`
      SELECT status::text AS status, count(*)::int AS total,
             min(created_at) AS oldest
      FROM export_jobs
      WHERE status IN ('PENDING','PROCESSING','FAILED')
      GROUP BY status
      ORDER BY status`;
    const calibrationRunning = await prisma.$queryRaw`
      SELECT count(*)::int AS total
      FROM statistics_calibration_runs
      WHERE status = 'RUNNING'`;
    return {
      outbox,
      fileDeletion,
      exports,
      calibrationRunning: calibrationRunning?.[0]?.total ?? 0,
    };
  } finally {
    await prisma.$disconnect();
  }
}

async function getSeedNick(databaseUrl) {
  const db = new PrismaClient({
    datasources: { db: { url: databaseUrl } },
  });
  try {
    const user = await db.user.findUnique({ where: { openid: SEED_OPENID } });
    return user?.nickname ?? null;
  } finally {
    await db.$disconnect();
  }
}

async function setSeedNick(databaseUrl, nickname) {
  const db = new PrismaClient({
    datasources: { db: { url: databaseUrl } },
  });
  try {
    await db.user.update({
      where: { openid: SEED_OPENID },
      data: { nickname },
    });
  } finally {
    await db.$disconnect();
  }
}

async function main() {
  const startedAt = new Date().toISOString();
  const owners = {
    primary: 'BE',
    secondary: ['PM（Go/No-Go / 阈值）', 'FE（真机缺口，本卡不代签）'],
    recordedBy: 'agent-session',
  };

  assert(process.env.DATABASE_URL, 'DATABASE_URL required');
  const baseUrl = process.env.DATABASE_URL;
  const cfg = parseDatabaseUrl(baseUrl);
  const drillUrl = adminUrl(baseUrl, drillDb);
  mkdirSync(backupRoot, { recursive: true });
  mkdirSync(join(root, 'docs'), { recursive: true });

  mark('P0_start', 'INFO', `owners=${owners.primary}; drillDb=${drillDb}`);

  // P1 预检：主库迁移干净 + 容器可达
  const mainMigrate = migrateStatus(baseUrl);
  assert(mainMigrate.ok, `main migrate status failed: ${mainMigrate.output}`);
  mark('P1_preflight_migrate', 'PASS', 'main schema up to date');

  docker('exec', pgContainer, 'pg_isready', '-U', cfg.user, '-d', cfg.database);
  docker('exec', redisContainer, 'redis-cli', 'ping');
  mark('P1_preflight_infra', 'PASS', `${pgContainer} + ${redisContainer}`);

  // P2 新环境：隔离库（dump 基线，禁止依赖空库全量 migrate）
  const provisionMethod = await cloneSourceAsDrill(baseUrl, cfg);
  mark('P2_new_env_provision', 'PASS', `method=${provisionMethod}`);
  issues.push({
    severity: 'INFO',
    note: '空库 migrate deploy 存在历史依赖断点；新环境采用 pg_dump 快照基线（不对主库 pg_terminate，保护现网 API）。',
  });

  // P3 迁移：演练库 status 干净；前向 deploy 幂等
  const deploy = spawnSync(
    process.execPath,
    [prismaCli(), 'migrate', 'deploy'],
    {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: drillUrl },
      maxBuffer: 20 * 1024 * 1024,
    },
  );
  assert((deploy.status ?? 1) === 0, `migrate deploy failed:\n${deploy.stdout}\n${deploy.stderr}`);
  const drillMigrate = migrateStatus(drillUrl);
  assert(drillMigrate.ok, `drill migrate status failed: ${drillMigrate.output}`);
  mark('P3_migrate', 'PASS', 'deploy + status clean on drill');

  // P4 种子
  runSeed(drillUrl);
  const nickAfterSeed = await getSeedNick(drillUrl);
  assert(nickAfterSeed === GOOD_NICK, `seed nickname mismatch: ${nickAfterSeed}`);
  mark('P4_seed', 'PASS', `openid=${SEED_OPENID} nick=${nickAfterSeed}`);

  // P5 烟测（现网 API/Worker；compose 拓扑）
  const smoke1 = await smokeApiAndWorker();
  const smoke1Ok = smoke1.every((r) => r.ok);
  assert(smoke1Ok, `smoke failed: ${JSON.stringify(smoke1)}`);
  mark('P5_smoke', 'PASS', smoke1.map((r) => r.name).join(','));

  // P6 告警库存（主库 = 现网观测面；演练库亦可查）
  const inventoryMain = await alertInventory(baseUrl);
  const inventoryDrill = await alertInventory(drillUrl);
  mark(
    'P6_alerts',
    'PASS',
    `main.outbox=${inventoryMain.outbox?.length ?? 0}; drill.calibrationRunning=${inventoryDrill.calibrationRunning}`,
  );

  // P7 发布前备份（回滚点）
  const checkpoint = join(backupRoot, `checkpoint-${Date.now()}.dump`);
  dumpDatabase(cfg, checkpoint);
  mark('P7_backup', 'PASS', checkpoint);

  // P8 模拟坏发布（可观测损坏）
  await setSeedNick(drillUrl, BROKEN_NICK);
  assert((await getSeedNick(drillUrl)) === BROKEN_NICK, 'failed to inject broken marker');
  mark('P8_inject_bad_change', 'PASS', `nick→${BROKEN_NICK}`);

  // P9 回滚恢复：空库 + pg_restore 检查点
  await dropAndRecreateEmpty(baseUrl, cfg);
  restoreDatabase(cfg, checkpoint);
  const nickAfterRestore = await getSeedNick(drillUrl);
  assert(
    nickAfterRestore === GOOD_NICK,
    `rollback failed, nick=${nickAfterRestore} expected ${GOOD_NICK}`,
  );
  const migrateAfterRestore = migrateStatus(drillUrl);
  assert(migrateAfterRestore.ok, 'migrate dirty after restore');
  mark('P9_rollback_restore', 'PASS', `nick restored; migrate clean`);

  // P10 再发布：幂等种子 + 二次烟测
  runSeed(drillUrl);
  assert((await getSeedNick(drillUrl)) === GOOD_NICK, 're-seed nick drift');
  const smoke2 = await smokeApiAndWorker();
  assert(
    smoke2.every((r) => r.ok),
    `re-publish smoke failed: ${JSON.stringify(smoke2)}`,
  );
  mark('P10_republish', 'PASS', 're-seed + smoke2');

  const finishedAt = new Date().toISOString();
  const report = {
    task: 'M8-QA-02',
    ok: true,
    startedAt,
    finishedAt,
    owners,
    apiBase,
    drillDb,
    provisionMethod,
    checkpoint,
    timeline,
    smoke: { first: smoke1, republish: smoke2 },
    alertInventory: { main: inventoryMain, drill: inventoryDrill },
    issues,
    gaps: [
      '云上 Docker 滚动/镜像回退未做',
      '真实 COS 附件卷未纳入本演练',
      'M8-FE-01 真机/弱网未覆盖',
      'M8-QA-01 角色手工/缺陷库签字未完成 → 本卡不得 Accepted',
      'M8-PM-02 灰度阈值待用户确认',
    ],
    note: '本机隔离发布演练 PASS ≠ 生产正式发布 Accepted',
  };

  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(`wrote ${reportPath}`);
  console.log('M8_QA_02_RELEASE_DRILL_OK');
}

main().catch((error) => {
  mark('FATAL', 'FAIL', error instanceof Error ? error.message : String(error));
  const report = {
    task: 'M8-QA-02',
    ok: false,
    finishedAt: new Date().toISOString(),
    timeline,
    issues,
    error: error instanceof Error ? error.message : String(error),
  };
  try {
    mkdirSync(join(root, 'docs'), { recursive: true });
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  } catch {
    /* ignore */
  }
  console.error('M8_QA_02_RELEASE_DRILL_FAIL');
  console.error(error);
  process.exit(1);
});
