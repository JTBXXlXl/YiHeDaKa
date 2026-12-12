/** Local-upload slow-stream probe. Run only on an isolated test database. */
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const { Readable } = require('node:stream');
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
const attempts = Number(process.env.EASYHE_REL_BE_03_UPLOADS || 12);
const delayMs = Number(process.env.EASYHE_REL_BE_03_STREAM_DELAY_MS || 3000);
if (
  !Number.isInteger(attempts) ||
  attempts < 1 ||
  attempts > 300 ||
  !Number.isInteger(delayMs) ||
  delayMs < 100 ||
  delayMs > 30000 ||
  fixture.users?.length < attempts + 60
)
  throw new Error('Invalid attempts, delay or fixture size');
const db = new PrismaClient();
const samples = [];
const uploadTimings = [];
const shortTimings = [];
let sampling = true;
let sampleError = null;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const percentile = (sorted, p) =>
  sorted.length ? Number(sorted[Math.ceil(sorted.length * p) - 1].toFixed(1)) : null;
const summarize = (rows) => {
  const statuses = {};
  for (const row of rows) statuses[row.status] = (statuses[row.status] || 0) + 1;
  const success = rows
    .filter((row) => row.status === '200')
    .map((row) => row.ms)
    .sort((a, b) => a - b);
  return {
    statuses,
    successP95Ms: percentile(success, 0.95),
    successP99Ms: percentile(success, 0.99),
  };
};
async function monitor() {
  while (sampling) {
    try {
      const rows = await db.$queryRaw`
        SELECT state, wait_event_type, cardinality(pg_blocking_pids(pid))::integer AS blockers
        FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()`;
      samples.push({
        total: rows.length,
        active: rows.filter((r) => r.state === 'active').length,
        idleInTransaction: rows.filter((r) => r.state === 'idle in transaction').length,
        blocked: rows.filter((r) => r.blockers > 0).length,
      });
    } catch (error) {
      sampleError = error instanceof Error ? error.name : 'SAMPLE_ERROR';
      break;
    }
    await sleep(100);
  }
}
async function request(url, options, rows) {
  const start = performance.now();
  try {
    const response = await fetch(url, options);
    const payload = await response.json().catch(() => null);
    rows.push({ status: String(response.status), ms: performance.now() - start });
    return { status: response.status, payload };
  } catch (error) {
    rows.push({
      status: error.name === 'AbortError' ? 'timeout' : 'network_error',
      ms: performance.now() - start,
    });
    return { status: 0, payload: null };
  }
}
async function createSession(user) {
  const response = await fetch(`${base.origin}/api/v1/uploads/sessions`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${user.token}`,
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({
      activityId: user.vars.checkinActivityId,
      batchId: randomUUID(),
      category: 'IMAGE',
      originalName: 'probe.png',
      mimeType: 'image/png',
      sizeBytes: 8,
    }),
  });
  const payload = await response.json().catch(() => null);
  if (response.status !== 200 || !payload?.data?.id)
    throw new Error(`Session preparation failed: HTTP ${response.status}`);
  return { user, id: payload.data.id };
}
async function upload(session) {
  const bytes = Buffer.from('89504e470d0a1a0a', 'hex');
  const stream = Readable.from(
    (async function* () {
      yield bytes.subarray(0, 4);
      await sleep(delayMs);
      yield bytes.subarray(4);
    })(),
  );
  return request(
    `${base.origin}/api/v1/uploads/local/${session.id}`,
    {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${session.user.token}`,
        'content-type': 'image/png',
        'content-length': '8',
      },
      body: stream,
      duplex: 'half',
    },
    uploadTimings,
  );
}
async function shortReads() {
  const until = performance.now() + delayMs + 1000;
  let index = 0;
  const pending = [];
  while (performance.now() < until) {
    const user = fixture.users[attempts + (index++ % 60)];
    pending.push(
      request(
        `${base.origin}/api/v1/activities/${user.vars.checkinActivityId}/checkins/feed?page=1&pageSize=20`,
        { headers: { authorization: `Bearer ${user.token}` } },
        shortTimings,
      ),
    );
    await sleep(50);
  }
  await Promise.all(pending);
}
async function main() {
  const [{ name }] = await db.$queryRaw`SELECT current_database() AS name`;
  if (!['easyhe_rel_be_01', 'easyhe_rel_be_03'].includes(name))
    throw new Error('Refusing to load a non-isolated database');
  const sessions = [];
  for (let i = 0; i < attempts; i += 20)
    sessions.push(
      ...(await Promise.all(fixture.users.slice(i, Math.min(i + 20, attempts)).map(createSession))),
    );
  const startedAt = new Date().toISOString();
  const monitoring = monitor();
  const uploads = sessions.map(upload);
  await sleep(200);
  const reads = shortReads();
  const outcomes = await Promise.all(uploads);
  await reads;
  sampling = false;
  await monitoring;
  // Finish accepted objects, cancel rejected sessions, and leave no intentionally live session.
  const finalization = { completed: 0, canceled: 0, failed: 0 };
  for (let i = 0; i < sessions.length; i++) {
    const session = sessions[i];
    const accepted = outcomes[i].status === 200;
    const response = await fetch(
      `${base.origin}/api/v1/uploads/sessions/${session.id}/${accepted ? 'complete' : 'cancel'}`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${session.user.token}` },
      },
    ).catch(() => null);
    if (response?.status === 200) finalization[accepted ? 'completed' : 'canceled']++;
    else finalization.failed++;
  }
  const peak = (key) => Math.max(0, ...samples.map((row) => row[key]));
  const result = {
    startedAt,
    endedAt: new Date().toISOString(),
    targetHost: base.host,
    database: name,
    attempts,
    delayMs,
    uploads: summarize(uploadTimings),
    shortReads: summarize(shortTimings),
    samples: samples.length,
    sampleError,
    peakConnections: peak('total'),
    peakActive: peak('active'),
    peakIdleInTransaction: peak('idleInTransaction'),
    peakBlocked: peak('blocked'),
    finalization,
  };
  const out = process.env.EASYHE_REL_BE_03_OUT;
  if (out) fs.writeFileSync(out, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(result, null, 2));
  if (
    sampleError ||
    finalization.failed ||
    uploadTimings.some((row) => !['200', '429'].includes(row.status))
  )
    process.exitCode = 1;
}
main()
  .finally(() => db.$disconnect())
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
