/** Preliminary same-activity checkin probe. No credentials or request bodies in output. */
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const { performance } = require('node:perf_hooks');
const { PrismaClient } = require('@prisma/client');

const fixturePath = process.env.EASYHE_REL_BE_01_FIXTURE;
const confirmedHost = process.env.EASYHE_REL_BE_03_CONFIRM_HOST;
if (!fixturePath || !confirmedHost || !process.env.DATABASE_URL)
  throw new Error('Fixture, confirmed host and isolated DATABASE_URL are required');
const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
const base = new URL(fixture.baseUrl);
if (
  base.host !== confirmedHost ||
  (base.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(base.hostname))
)
  throw new Error('Target host confirmation or HTTPS requirement failed');
const count = Number(process.env.EASYHE_REL_BE_03_USERS || 300);
if (!Number.isInteger(count) || count < 1 || count > 300 || fixture.users?.length < count)
  throw new Error('Need 1–300 distinct fixture users');
const activityId = fixture.users[0].vars?.checkinActivityId;
if (
  !/^[0-9a-f-]{36}$/.test(activityId || '') ||
  fixture.users.slice(0, count).some((user) => user.vars?.checkinActivityId !== activityId)
)
  throw new Error('All users must share one checkin activity');
const db = new PrismaClient();
const timings = [];
const samples = [];
let sampleError = null;
let sampling = true;
function percentile(sorted, p) {
  return sorted.length ? Number(sorted[Math.ceil(sorted.length * p) - 1].toFixed(1)) : null;
}
async function sample() {
  while (sampling) {
    try {
      const rows = await db.$queryRaw`
        SELECT state, wait_event_type, wait_event,
          cardinality(pg_blocking_pids(pid))::integer AS blockers
        FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()`;
      samples.push({
        total: rows.length,
        active: rows.filter((row) => row.state === 'active').length,
        idleInTransaction: rows.filter((row) => row.state === 'idle in transaction').length,
        blocked: rows.filter((row) => row.blockers > 0).length,
        lockWait: rows.filter((row) => row.wait_event_type === 'Lock').length,
      });
    } catch (error) {
      sampleError = error instanceof Error ? error.name : 'SAMPLE_ERROR';
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
async function issue(user) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  const started = performance.now();
  try {
    const response = await fetch(`${base.origin}/api/v1/checkins`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${user.token}`,
        'content-type': 'application/json',
        'idempotency-key': randomUUID(),
      },
      body: JSON.stringify({ activityId, title: '并发基线', text: '隔离环境测试内容' }),
      signal: controller.signal,
    });
    await response.arrayBuffer();
    timings.push({ status: String(response.status), ms: performance.now() - started });
  } catch (error) {
    timings.push({
      status: error.name === 'AbortError' ? 'timeout' : 'network_error',
      ms: performance.now() - started,
    });
  } finally {
    clearTimeout(timer);
  }
}
async function main() {
  const [{ name }] = await db.$queryRaw`SELECT current_database() AS name`;
  if (!['easyhe_rel_be_01', 'easyhe_rel_be_03'].includes(name))
    throw new Error('Refusing to load a non-isolated database');
  const before = await db.checkinSubmission.count({ where: { activityId } });
  const startedAt = new Date().toISOString();
  const monitor = sample();
  await Promise.all(fixture.users.slice(0, count).map(issue));
  sampling = false;
  await monitor;
  const after = await db.checkinSubmission.count({ where: { activityId } });
  const statuses = {};
  for (const row of timings) statuses[row.status] = (statuses[row.status] || 0) + 1;
  const success = timings
    .filter((row) => row.status === '200')
    .map((row) => row.ms)
    .sort((a, b) => a - b);
  const peak = (key) => Math.max(0, ...samples.map((row) => row[key]));
  const result = {
    startedAt,
    endedAt: new Date().toISOString(),
    targetHost: base.host,
    database: name,
    users: count,
    statuses,
    successfulP50Ms: percentile(success, 0.5),
    successfulP95Ms: percentile(success, 0.95),
    successfulP99Ms: percentile(success, 0.99),
    before,
    after,
    delta: after - before,
    samples: samples.length,
    sampleError,
    peakConnections: peak('total'),
    peakActive: peak('active'),
    peakIdleInTransaction: peak('idleInTransaction'),
    peakBlocked: peak('blocked'),
    peakLockWait: peak('lockWait'),
  };
  const out = process.env.EASYHE_REL_BE_03_OUT;
  if (out) fs.writeFileSync(out, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(result, null, 2));
  if (statuses['200'] !== count || result.delta !== count || sampleError) process.exitCode = 1;
}
main()
  .finally(() => db.$disconnect())
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
