/**
 * M8-BE-06 运维冒烟：compose 配置、API 健康、Worker 依赖探活、告警库存 SQL。
 * 用法：node scripts/m8-be-06-ops-smoke.cjs
 * 可选：EASYHE_API=http://127.0.0.1:3000/api/v1
 */
require('dotenv/config');
const { spawnSync } = require('node:child_process');
const { writeFileSync, mkdirSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { PrismaClient } = require('@prisma/client');
const Redis = require('ioredis');

const root = resolve(__dirname, '..');
const apiBase = (process.env.EASYHE_API || 'http://127.0.0.1:3000/api/v1').replace(/\/$/, '');
const reportPath = join(root, 'docs', 'archive', 'reports', 'm8-be-06-ops-smoke-latest.json');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function fetchJson(url) {
  const response = await fetch(url);
  const json = await response.json().catch(() => ({}));
  return { status: response.status, json };
}

async function main() {
  const startedAt = new Date().toISOString();
  const rows = [];

  const compose = spawnSync('docker', ['compose', 'config', '--quiet'], {
    cwd: root,
    encoding: 'utf8',
  });
  rows.push({
    name: 'docker_compose_config',
    ok: (compose.status ?? 1) === 0,
    detail: (compose.stderr || compose.stdout || '').trim().slice(0, 200) || 'ok',
  });

  const live = await fetchJson(`${apiBase}/health/live`);
  rows.push({
    name: 'api_health_live',
    ok: live.status === 200 && (live.json.code === 'OK' || live.json.data?.status === 'ok'),
    detail: `HTTP ${live.status} code=${live.json.code}`,
  });

  const ready = await fetchJson(`${apiBase}/health/ready`);
  rows.push({
    name: 'api_health_ready',
    ok:
      ready.status === 200 &&
      (ready.json.code === 'OK' || ready.json.data?.status === 'ready') &&
      ready.json.data?.dependencies?.postgres === 'up' &&
      ready.json.data?.dependencies?.redis === 'up',
    detail: `HTTP ${ready.status} deps=${JSON.stringify(ready.json.data?.dependencies || {})}`,
  });

  const worker = spawnSync(process.execPath, [join(root, 'scripts', 'worker-healthcheck.cjs')], {
    cwd: root,
    encoding: 'utf8',
    env: process.env,
  });
  rows.push({
    name: 'worker_dependency_ping',
    ok: (worker.status ?? 1) === 0 && /WORKER_READY/.test(worker.stdout || ''),
    detail: (worker.stdout || worker.stderr || '').trim().slice(0, 200),
  });

  const prisma = new PrismaClient();
  const inventory = {};
  try {
    inventory.outbox = await prisma.$queryRaw`
      SELECT status::text AS status, count(*)::int AS total,
             min(created_at) AS oldest
      FROM outbox_events
      WHERE status IN ('PENDING','DISPATCHING','FAILED','DEAD_LETTER')
      GROUP BY status
      ORDER BY status`;
    inventory.fileDeletion = await prisma.$queryRaw`
      SELECT status::text AS status, count(*)::int AS total,
             min(created_at) AS oldest
      FROM file_deletion_jobs
      WHERE status IN ('PENDING','FAILED','RUNNING','DEAD_LETTER')
      GROUP BY status
      ORDER BY status`;
    inventory.exports = await prisma.$queryRaw`
      SELECT status::text AS status, count(*)::int AS total,
             min(created_at) AS oldest
      FROM export_jobs
      WHERE status IN ('PENDING','PROCESSING','FAILED')
      GROUP BY status
      ORDER BY status`;
    inventory.calibrationRunning = await prisma.$queryRaw`
      SELECT count(*)::int AS total
      FROM statistics_calibration_runs
      WHERE status = 'RUNNING'`;
    rows.push({
      name: 'alert_inventory_sql',
      ok: true,
      detail: {
        outbox: inventory.outbox,
        fileDeletion: inventory.fileDeletion,
        exports: inventory.exports,
        calibrationRunning: inventory.calibrationRunning?.[0]?.total ?? 0,
      },
    });
  } finally {
    await prisma.$disconnect();
  }

  const redis = new Redis({
    host: process.env.REDIS_HOST || '127.0.0.1',
    port: Number(process.env.REDIS_PORT || 6379),
    password: process.env.REDIS_PASSWORD || undefined,
    db: Number(process.env.REDIS_DB || 0),
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    connectTimeout: 2000,
    enableOfflineQueue: false,
  });
  try {
    await redis.connect();
    const info = await redis.info('persistence');
    const aof = /aof_enabled:(\d)/.exec(info);
    rows.push({
      name: 'redis_aof',
      ok: aof?.[1] === '1',
      detail: `aof_enabled=${aof?.[1] ?? 'unknown'}`,
    });
  } finally {
    redis.disconnect();
  }

  const ok = rows.every((row) => row.ok);
  for (const row of rows) {
    console.log(`${row.ok ? 'PASS' : 'FAIL'}  ${row.name}  ${typeof row.detail === 'string' ? row.detail : 'ok'}`);
  }
  assert(ok, 'ops smoke failed');

  const report = {
    task: 'M8-BE-06',
    startedAt,
    finishedAt: new Date().toISOString(),
    ok: true,
    apiBase,
    rows,
    inventory,
  };
  mkdirSync(join(root, 'docs'), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`wrote ${reportPath}`);
  console.log('OPS_SMOKE_OK');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
