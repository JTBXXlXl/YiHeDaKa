/** Local real-process failure drill. Own containers only; no .env, deployment or schema fallback. */
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const { spawnSync, fork } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { createServer } = require('node:net');
const { PrismaClient } = require('@prisma/client');
const Redis = require('ioredis');
const { Queue, QueueEvents } = require('bullmq');
const ExcelJS = require('exceljs');

const root = path.resolve(__dirname, '..');
const suffix = randomUUID().slice(0, 8);
const runId = `mp-${suffix}`;
const relativeOutput = `tmp/${runId}`;
const output = path.join(root, relativeOutput);
fs.mkdirSync(output);
const pgName = `easyhe-qa-mp-${suffix}-pg`;
const redisName = `easyhe-qa-mp-${suffix}-redis`;
const owned = [];
const children = [];
const summary = {
  runId,
  startedAt: new Date().toISOString(),
  cases: [],
  timeline: [],
  timing: {
    bullmq: 'unchanged production defaults (30s lock/30s stalled scan)',
    outboxPollMs: 250,
    outboxLeaseMs: 2000,
  },
};
summary.plannedCases = [
  'MP-EXP-00',
  'MP-EXP-01',
  'MP-EXP-02',
  'MP-EXP-03',
  'MP-OB-01',
  'MP-OB-02',
  'MP-OB-03',
  'MP-REDIS-01',
  'MP-REDIS-02',
  'MP-API-01',
];
let db,
  redis,
  exportQueue,
  domainQueue,
  exportEvents,
  domainEvents,
  api,
  worker,
  env,
  baseUrl,
  token,
  userId,
  activityId;
let finished = false;
const delay = (ms) => new Promise((done) => setTimeout(done, ms));
const safe = (value) =>
  String(value)
    .replace(/(https?:\/\/[^\s?#]+)[?#][^\s]+/g, '$1?[REDACTED]')
    .replace(/(Bearer\s+)\S+/gi, '$1[REDACTED]');
function save() {
  fs.writeFileSync(path.join(output, 'summary.json'), JSON.stringify(summary, null, 2));
}
function event(kind, data = {}) {
  const row = { at: new Date().toISOString(), kind, ...data };
  summary.timeline.push(row);
  save();
  console.log(JSON.stringify(row));
}
function command(label, executable, args, childEnv = process.env) {
  const result = spawnSync(executable, args, {
    cwd: root,
    env: childEnv,
    encoding: 'utf8',
    timeout: 120000,
    maxBuffer: 12 * 1024 * 1024,
    windowsHide: true,
  });
  fs.writeFileSync(
    path.join(output, `${label}.log`),
    safe(`${result.stdout || ''}\n${result.stderr || ''}`),
  );
  if (result.status !== 0)
    throw new Error(
      `${label} failed (exit ${result.status ?? result.error?.code}); inspect local log`,
    );
  return result.stdout.trim();
}
function docker(label, args) {
  return command(label, 'docker', args);
}
function own(name) {
  assert(owned.includes(name) && /^easyhe-qa-mp-[a-f0-9]{8}-(pg|redis)$/.test(name));
}
async function startContainer(name, image, port, options = [], commandArgs = []) {
  const reservation = createServer();
  await new Promise((done) => reservation.listen(0, '127.0.0.1', done));
  const hostPort = reservation.address().port;
  await new Promise((done) => reservation.close(done));
  docker(`create-${port}`, [
    'run',
    '-d',
    '--name',
    name,
    '-p',
    `127.0.0.1:${hostPort}:${port}`,
    ...options,
    image,
    ...commandArgs,
  ]);
  owned.push(name);
  const published = Number(
    docker(`port-${port}`, ['port', name, `${port}/tcp`])
      .split(':')
      .at(-1),
  );
  assert.equal(published, hostPort);
  return published;
}
async function waitFor(label, read, accept, timeout = 90000) {
  const start = Date.now();
  let last,
    logged = 0;
  while (Date.now() - start < timeout) {
    last = await read();
    if (accept(last)) return last;
    if (Date.now() - logged >= 10000) {
      event('waiting', { label, elapsedMs: Date.now() - start });
      logged = Date.now();
    }
    await delay(250);
  }
  throw new Error(`${label} timed out; last=${safe(JSON.stringify(last))}`);
}
function child(label, entry, extraEnv = {}, preload = false) {
  const processChild = fork(path.join(root, entry), [], {
    cwd: root,
    env: { ...env, ...extraEnv },
    silent: true,
    windowsHide: true,
    execArgv: preload ? ['--require', path.join(__dirname, 'p0-multiprocess-preload.cjs')] : [],
  });
  const log = fs.createWriteStream(path.join(output, `${label}.log`));
  processChild.stdout.pipe(log, { end: false });
  processChild.stderr.pipe(log, { end: false });
  const item = { label, child: processChild, messages: [], closed: false };
  children.push(item);
  processChild.on('message', (message) => {
    item.messages.push(message);
    event('child-message', { label, ...message });
  });
  processChild.once('close', (code, signal) => {
    item.closed = true;
    log.end();
    event('process-exited', { label, pid: processChild.pid, code, signal });
  });
  event('process-started', { label, pid: processChild.pid });
  return item;
}
async function terminate(item) {
  if (!item || item.closed) return;
  const closed = new Promise((done) => item.child.once('close', done));
  item.child.kill('SIGKILL');
  await closed;
}
async function startWorker(label, mode = 'observe', target = '') {
  await terminate(worker);
  worker = child(
    label,
    'dist/apps/worker/main.js',
    { QA_MP_FAULT: mode, QA_MP_TARGET: target },
    true,
  );
  return worker;
}
async function checkpoint(item, stage) {
  return waitFor(
    stage,
    async () => {
      if (item.closed) throw new Error(`${item.label} exited before checkpoint`);
      return item.messages.find(
        (message) => message.type === 'checkpoint' && message.stage === stage,
      );
    },
    Boolean,
    30000,
  );
}
async function request(url, options = {}) {
  const response = await fetch(new URL(url, baseUrl), {
    ...options,
    signal: AbortSignal.timeout(8000),
    headers: {
      authorization: `Bearer ${token}`,
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...options.headers,
    },
  });
  return { status: response.status, body: await response.json() };
}
async function createExport(label) {
  const day = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const result = await request('/api/v1/export-jobs', {
    method: 'POST',
    headers: { 'idempotency-key': `mp-${label}-${randomUUID()}` },
    body: JSON.stringify({
      activityId,
      exportType: 'MEMBER',
      from: day,
      to: day,
      fields: ['NICKNAME', 'SUBMISSION_COUNT'],
    }),
  });
  assert.equal(result.status, 201);
  assert.equal(result.body.code, 'OK');
  return result.body.data.id;
}
async function exportFinished(id) {
  await waitFor(
    'export queue completed',
    async () => (await exportQueue.getJob(id))?.getState(),
    (state) => state === 'completed',
  );
  const row = await db.exportJob.findUniqueOrThrow({ where: { id } });
  assert.equal(row.status, 'SUCCEEDED');
  assert(fs.existsSync(path.join(root, env.LOCAL_STORAGE_ROOT, row.objectKey)));
  assert.equal(await db.auditLog.count({ where: { targetId: id, action: 'EXPORT_SUCCEEDED' } }), 1);
  return row;
}
async function checkin(label) {
  const result = await request('/api/v1/checkins', {
    method: 'POST',
    headers: { 'idempotency-key': `mp-${label}-${randomUUID()}` },
    body: JSON.stringify({ activityId, title: '多进程故障验证', text: `隔离测试 ${label}` }),
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.code, 'OK');
  const record = await db.outboxEvent.findFirstOrThrow({
    where: { aggregateId: result.body.data.id, eventType: 'Checkin.Submitted' },
  });
  return record.id;
}
async function projectionCount() {
  const rows = await db.userActivityMonthlyStat.findMany({ where: { activityId, userId } });
  return rows.reduce((sum, row) => sum + row.submissionCount, 0);
}
async function published(id, count) {
  await waitFor(
    'domain queue completed',
    async () => (await domainQueue.getJob(id))?.getState(),
    (state) => state === 'completed',
  );
  const row = await db.outboxEvent.findUniqueOrThrow({ where: { id } });
  assert.equal(row.status, 'PUBLISHED');
  assert.equal(
    await db.processedEvent.count({ where: { eventId: id, consumer: 'domain-events-v1' } }),
    1,
  );
  assert.equal(await projectionCount(), count);
  assert.equal(await db.checkinSubmission.count({ where: { activityId, status: 'VALID' } }), count);
  return row;
}
function result(id, status, evidence) {
  summary.cases.push({ id, status, evidence });
  event('case-finished', { id, status, evidence });
}

async function main() {
  event('run-started', { output: relativeOutput });
  const pgPort = await startContainer(pgName, 'postgres:17-alpine', 5432, [
    '-e',
    'POSTGRES_USER=qa',
    '-e',
    `POSTGRES_DB=easyhe_mp_${suffix}`,
    '-e',
    'POSTGRES_HOST_AUTH_METHOD=trust',
  ]);
  const redisPort = await startContainer(
    redisName,
    'redis:7.4-alpine',
    6379,
    [],
    ['redis-server', '--appendonly', 'yes', '--save', ''],
  );
  await waitFor(
    'postgres ready',
    async () =>
      spawnSync('docker', ['exec', pgName, 'pg_isready', '-U', 'qa', '-d', `easyhe_mp_${suffix}`])
        .status,
    (code) => code === 0,
    15000,
  );
  const server = createServer();
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const apiPort = server.address().port;
  await new Promise((done) => server.close(done));
  env = {
    ...process.env,
    NODE_ENV: 'test',
    TZ: 'Asia/Shanghai',
    APP_HOST: '127.0.0.1',
    API_PORT: String(apiPort),
    DOTENV_CONFIG_PATH: path.join(output, 'no-dotenv'),
    DATABASE_URL: `postgresql://qa@127.0.0.1:${pgPort}/easyhe_mp_${suffix}?schema=public`,
    REDIS_HOST: '127.0.0.1',
    REDIS_PORT: String(redisPort),
    REDIS_DB: '0',
    REDIS_PASSWORD: '',
    QUEUE_PREFIX: runId,
    OUTBOX_POLL_INTERVAL_MS: '250',
    OUTBOX_BATCH_SIZE: '50',
    OUTBOX_LOCK_TIMEOUT_MS: '2000',
    OUTBOX_MAX_ATTEMPTS: '5',
    AUTH_TOKEN_PEPPER: 'qa-only-multiprocess-pepper-000000000000000000',
    WECHAT_CONTENT_SAFETY_MODE: 'sandbox',
    WECHAT_NOTIFICATION_MODE: 'unavailable',
    COS_MODE: 'local',
    LOCAL_STORAGE_ROOT: `${relativeOutput}/objects`,
    CONTENT_SAFETY_DRAFT_KEY: Buffer.alloc(32, 2).toString('base64'),
    LOG_LEVEL: 'debug',
    QA_MULTIPROCESS: '1',
  };
  summary.environment = {
    pgPort,
    redisPort,
    apiPort,
    database: `easyhe_mp_${suffix}`,
    queuePrefix: runId,
    storage: env.LOCAL_STORAGE_ROOT,
    node: process.version,
    platform: process.platform,
  };
  command(
    'prisma-generate',
    process.execPath,
    ['node_modules/prisma/build/index.js', 'generate'],
    env,
  );
  command(
    'build',
    process.execPath,
    ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json'],
    env,
  );
  command(
    'migrations',
    process.execPath,
    ['node_modules/prisma/build/index.js', 'migrate', 'deploy'],
    env,
  );
  db = new PrismaClient({ datasources: { db: { url: env.DATABASE_URL } } });
  await db.$connect();
  userId = randomUUID();
  activityId = randomUUID();
  await db.user.create({
    data: { id: userId, openid: `mp_${suffix}`, nickname: '隔离多进程用户' },
  });
  await db.activity.create({
    data: {
      id: activityId,
      ownerId: userId,
      type: 'CHECKIN',
      title: '隔离故障链活动',
      status: 'PUBLISHED',
      startAt: new Date(Date.now() - 86400000),
      timezone: 'Asia/Shanghai',
      rule: {
        create: {
          frequencyType: 'DAILY',
          dailySubmissionLimit: 10,
          contentRule: {
            text: { enabled: true, required: false, maxLength: 5000 },
            minimumContentTypes: 1,
          },
        },
      },
      members: {
        create: {
          userId,
          role: 'OWNER',
          status: 'ACTIVE',
          joinedAt: new Date(Date.now() - 86400000),
        },
      },
    },
  });
  // Seed a legitimate local session with the real issuer; login's external WeChat exchange is out of scope.
  const { AuthService } = require(path.join(root, 'dist/src/modules/auth/auth.service.js'));
  const auth = new AuthService(db, { get: () => env.AUTH_TOKEN_PEPPER }, null, null, null);
  const issued = auth.issue(userId, new Date());
  await db.authSession.create({ data: issued.session });
  token = issued.tokens.accessToken;
  const connection = { host: '127.0.0.1', port: redisPort, maxRetriesPerRequest: null };
  redis = new Redis(connection);
  exportQueue = new Queue('exports', { connection, prefix: runId });
  domainQueue = new Queue('domain-events', { connection, prefix: runId });
  exportEvents = new QueueEvents('exports', { connection, prefix: runId });
  domainEvents = new QueueEvents('domain-events', { connection, prefix: runId });
  for (const [name, client] of [
    ['parent-redis', redis],
    ['export-queue', exportQueue],
    ['domain-queue', domainQueue],
    ['export-events', exportEvents],
    ['domain-events', domainEvents],
  ])
    client.on('error', (error) =>
      event('dependency-error', { component: name, errorCode: error.name }),
    );
  const stalled = { exports: [], domain: [] };
  exportEvents.on('stalled', ({ jobId }) => {
    stalled.exports.push(jobId);
    event('bullmq-stalled', { queue: 'exports', jobId });
  });
  domainEvents.on('stalled', ({ jobId }) => {
    stalled.domain.push(jobId);
    event('bullmq-stalled', { queue: 'domain-events', jobId });
  });
  await Promise.all([exportEvents.waitUntilReady(), domainEvents.waitUntilReady()]);
  baseUrl = `http://127.0.0.1:${apiPort}`;
  api = child('api', 'dist/apps/api/main.js');
  await waitFor(
    'full API ready',
    async () => {
      if (api.closed) throw new Error('API exited during startup');
      return request('/api/v1/health/ready').catch(() => ({ status: 0 }));
    },
    (r) => r.status === 200,
    30000,
  );
  assert.equal((await request('/api/v1/auth/me')).status, 200);

  // Export uploaded, DB not yet committed: real process death + default stalled redelivery.
  const firstExport = await createExport('upload-crash');
  const firstWorker = await startWorker('export-upload-crash', 'export-uploaded', firstExport);
  const uploaded = await checkpoint(firstWorker, 'export-uploaded');
  assert.equal((await exportQueue.getJob(firstExport)).id, firstExport);
  assert.equal(await (await exportQueue.getJob(firstExport)).getState(), 'active');
  assert.equal(
    (await db.exportJob.findUniqueOrThrow({ where: { id: firstExport } })).status,
    'PROCESSING',
  );
  assert(fs.existsSync(path.join(root, env.LOCAL_STORAGE_ROOT, uploaded.objectKey)));
  const activeIntent = await db.exportObject.findUniqueOrThrow({
    where: { objectKey: uploaded.objectKey },
  });
  await delay(11_000);
  const heartbeat = await db.exportObject.findUniqueOrThrow({ where: { id: activeIntent.id } });
  assert(heartbeat.leaseUntil > activeIntent.leaseUntil);
  const protectJob = await exportQueue.add('reconcile', {}, { jobId: `protect-${firstExport}` });
  await waitFor(
    'real reconcile protects in-flight upload',
    () => protectJob.getState(),
    (state) => state === 'completed',
  );
  assert(fs.existsSync(path.join(root, env.LOCAL_STORAGE_ROOT, uploaded.objectKey)));
  assert.equal(
    (await db.exportObject.findUniqueOrThrow({ where: { id: activeIntent.id } })).state,
    'UPLOADING',
  );
  result('MP-EXP-00', 'PASS', {
    id: firstExport,
    heartbeatExtended: true,
    inFlightObjectPreserved: true,
    reconcileCompleted: true,
  });
  await terminate(firstWorker);
  await startWorker('export-upload-recovery');
  const firstDone = await exportFinished(firstExport);
  assert(stalled.exports.includes(firstExport));
  assert.notEqual(firstDone.objectKey, uploaded.objectKey);
  result('MP-EXP-01', 'PASS', {
    id: firstExport,
    crashedPid: firstWorker.child.pid,
    recoveryPid: worker.child.pid,
    stalled: true,
    status: firstDone.status,
    publishedObjectExists: true,
  });
  await waitFor(
    'crashed export upload reclaimed by scheduled reconcile',
    async () => {
      assert(fs.existsSync(path.join(root, env.LOCAL_STORAGE_ROOT, firstDone.objectKey)));
      return fs.existsSync(path.join(root, env.LOCAL_STORAGE_ROOT, uploaded.objectKey));
    },
    (exists) => !exists,
    180000,
  );
  const intent = await db.exportObject.findUniqueOrThrow({
    where: { objectKey: uploaded.objectKey },
  });
  assert.equal(intent.state, 'CLEANUP_PENDING');
  assert(intent.lastDeletedAt);
  result('MP-EXP-02', 'PASS', {
    id: firstExport,
    uploadedObject: uploaded.objectKey,
    orphanExists: false,
    cleanupRecorded: true,
    observation:
      'Expired upload intent was fenced and reclaimed by the actual background reconcile; winner remained readable.',
  });

  await terminate(worker);
  const secondExport = await createExport('commit-crash');
  const committedWorker = await startWorker(
    'export-commit-crash',
    'export-committed',
    secondExport,
  );
  await checkpoint(committedWorker, 'export-committed');
  const before = await db.exportJob.findUniqueOrThrow({ where: { id: secondExport } });
  assert.equal(before.status, 'SUCCEEDED');
  assert.equal(await (await exportQueue.getJob(secondExport)).getState(), 'active');
  await terminate(committedWorker);
  await startWorker('export-commit-recovery');
  const after = await exportFinished(secondExport);
  assert.equal(after.objectKey, before.objectKey);
  assert(stalled.exports.includes(secondExport));
  result('MP-EXP-03', 'PASS', {
    id: secondExport,
    status: after.status,
    stalled: true,
    objectKeyUnchanged: true,
    successAudits: 1,
  });

  await terminate(worker);
  const claimedId = await checkin('claim-crash');
  const claimWorker = await startWorker('outbox-claim-crash', 'outbox-claimed', claimedId);
  await checkpoint(claimWorker, 'outbox-claimed');
  assert.equal(
    (await db.outboxEvent.findUniqueOrThrow({ where: { id: claimedId } })).status,
    'DISPATCHING',
  );
  assert.equal(await domainQueue.getJob(claimedId), undefined);
  await terminate(claimWorker);
  await startWorker('outbox-claim-recovery');
  await published(claimedId, 1);
  result('MP-OB-01', 'PASS', {
    eventId: claimedId,
    queueMissingBeforeCrash: true,
    leaseRecovered: true,
    receipts: 1,
    projectionCount: 1,
  });

  await terminate(worker);
  const transactionId = await checkin('transaction-crash');
  const transactionWorker = await startWorker(
    'outbox-transaction-crash',
    'outbox-uncommitted',
    transactionId,
  );
  await checkpoint(transactionWorker, 'outbox-uncommitted');
  assert.equal(await db.processedEvent.count({ where: { eventId: transactionId } }), 0);
  assert.equal(await projectionCount(), 1);
  await terminate(transactionWorker);
  assert.equal(await db.processedEvent.count({ where: { eventId: transactionId } }), 0);
  assert.equal(await projectionCount(), 1);
  await startWorker('outbox-transaction-recovery');
  await published(transactionId, 2);
  assert(stalled.domain.includes(transactionId));
  result('MP-OB-02', 'PASS', {
    eventId: transactionId,
    rolledBackReceipt: true,
    rolledBackProjection: true,
    stalled: true,
    receipts: 1,
    projectionCount: 2,
  });

  await terminate(worker);
  const committedId = await checkin('ack-crash');
  const eventWorker = await startWorker('outbox-commit-crash', 'outbox-committed', committedId);
  await checkpoint(eventWorker, 'outbox-committed');
  assert.equal(await db.processedEvent.count({ where: { eventId: committedId } }), 1);
  assert.equal(await projectionCount(), 3);
  await terminate(eventWorker);
  const recoveredWorker = await startWorker('outbox-commit-recovery', 'observe', committedId);
  await published(committedId, 3);
  assert(stalled.domain.includes(committedId));
  assert(
    recoveredWorker.messages.some(
      (m) => m.type === 'domain-result' && m.eventId === committedId && m.duplicate === true,
    ),
  );
  result('MP-OB-03', 'PASS', {
    eventId: committedId,
    stalled: true,
    duplicate: true,
    receipts: 1,
    projectionCount: 3,
  });

  // Complete HTTP chain. Keep the very same API PID and legitimate session alive.
  const apiPid = api.child.pid;
  for (let round = 1; round <= 2; round++) {
    own(redisName);
    docker(`redis-stop-${round}`, ['stop', '--time', '1', redisName]);
    const start = Date.now();
    const failed = await request('/api/v1/auth/me');
    assert.equal(failed.status, 503);
    assert.equal(failed.body.code, 'SERVICE_UNAVAILABLE');
    assert.equal((await request('/api/v1/health/live')).status, 200);
    assert.equal((await request('/api/v1/health/ready')).status, 503);
    await delay(3500);
    docker(`redis-start-${round}`, ['start', redisName]);
    assert.equal(
      Number(
        docker(`redis-restarted-port-${round}`, ['port', redisName, '6379/tcp']).split(':').at(-1),
      ),
      redisPort,
      'Redis endpoint must remain stable across restart',
    );
    const recovered = await waitFor(
      'same API recovers after Redis restart',
      async () => request('/api/v1/auth/me').catch(() => ({ status: 0 })),
      (r) => r.status === 200,
      30000,
    );
    assert.equal(recovered.body.data.id, userId);
    assert.equal(api.closed, false);
    assert.equal(api.child.pid, apiPid);
    await waitFor(
      'ready recovers',
      async () => request('/api/v1/health/ready'),
      (r) => r.status === 200,
      20000,
    );
    result(`MP-REDIS-0${round}`, 'PASS', {
      apiPid,
      samePid: true,
      failureHttp: failed.status,
      failureCode: failed.body.code,
      liveHttp: 200,
      readyDuringOutage: 503,
      recoveredHttp: recovered.status,
      elapsedMs: Date.now() - start,
    });
  }
  const finalExport = await createExport('after-redis');
  await exportFinished(finalExport);
  const grant = await request(`/api/v1/export-jobs/${finalExport}/download-url`);
  assert.equal(grant.status, 200);
  const downloaded = await fetch(new URL(grant.body.data.url, baseUrl), {
    signal: AbortSignal.timeout(8000),
  });
  assert.equal(downloaded.status, 200);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(await downloaded.arrayBuffer()));
  assert.equal(workbook.worksheets[0].getRow(2).getCell(1).value, '隔离多进程用户');
  assert.equal(workbook.worksheets[0].getRow(2).getCell(2).value, 3);
  result('MP-API-01', 'PASS', {
    id: finalExport,
    apiPid,
    createHttp: 201,
    downloadHttp: 200,
    worksheetRows: workbook.worksheets[0].rowCount,
    submissionCount: 3,
  });
}

async function cleanup() {
  if (finished) return;
  finished = true;
  for (const item of [...children].reverse()) await terminate(item).catch(() => {});
  if (owned.includes(redisName)) {
    try {
      own(redisName);
      docker('cleanup-redis-ensure-running', ['start', redisName]);
    } catch {}
  }
  for (const client of [exportEvents, domainEvents, exportQueue, domainQueue]) {
    if (client) {
      // Do not queue QUIT indefinitely if the failure left the endpoint offline.
      await client.disconnect().catch(() => {});
      await client.close().catch(() => {});
    }
  }
  if (redis) redis.disconnect();
  if (db) {
    try {
      const snapshot = {
        exportObjects: await db.exportObject.findMany({
          select: {
            id: true,
            jobId: true,
            objectKey: true,
            state: true,
            leaseUntil: true,
            lastDeletedAt: true,
            cleanupCount: true,
          },
        }),
        exports: await db.exportJob.findMany({
          select: { id: true, status: true, objectKey: true, rowCount: true },
        }),
        outbox: await db.outboxEvent.findMany({
          select: { id: true, eventType: true, status: true, retryCount: true },
        }),
        receiptCount: await db.processedEvent.count(),
      };
      fs.writeFileSync(path.join(output, 'database-final.json'), JSON.stringify(snapshot, null, 2));
    } catch (error) {
      summary.snapshotError = safe(error.message);
    }
    await db.$disconnect();
  }
  summary.cleanup = [];
  for (const name of [...owned].reverse()) {
    own(name);
    try {
      docker(`cleanup-${name}`, ['rm', '-f', '-v', name]);
      summary.cleanup.push({ name, removed: true });
    } catch (error) {
      summary.cleanup.push({ name, removed: false, error: safe(error.message) });
    }
  }
  summary.finishedAt = new Date().toISOString();
  summary.counts = {
    passed: summary.cases.filter((row) => row.status === 'PASS').length,
    failed: summary.cases.filter((row) => row.status === 'FAIL').length,
  };
  summary.unexecuted = summary.plannedCases
    .filter((id) => !summary.cases.some((row) => row.id === id))
    .map((id) => ({
      id,
      status: 'BLOCKED',
      reason: summary.blocker || 'Run ended before this case',
    }));
  summary.childrenStopped = children.every((item) => item.closed);
  const sources = [
    'src/modules/export/export.worker.ts',
    'src/modules/file/storage.gateway.ts',
    'src/infrastructure/outbox/outbox-relay.service.ts',
    'src/infrastructure/outbox/domain-event.processor.ts',
    'src/common/http/redis-throttler.storage.ts',
    'src/common/http/timeout-safe-redis.ts',
    'scripts/p0-multiprocess-preload.cjs',
    'scripts/p0-multiprocess-validation.cjs',
  ];
  fs.writeFileSync(
    path.join(output, 'source-manifest.json'),
    JSON.stringify(
      sources.map((file) => ({
        file,
        sha256: createHash('sha256')
          .update(fs.readFileSync(path.join(root, file)))
          .digest('hex'),
      })),
      null,
      2,
    ),
  );
  save();
  console.log(`Evidence: ${output}`);
}

main()
  .catch((error) => {
    summary.blocker = safe(error.message);
    event('run-blocked', { reason: summary.blocker });
    process.exitCode = 1;
  })
  .finally(async () => {
    await cleanup();
    if (
      summary.cases.some((row) => row.status === 'FAIL') ||
      summary.cleanup.some((row) => !row.removed)
    )
      process.exitCode = 1;
  });
