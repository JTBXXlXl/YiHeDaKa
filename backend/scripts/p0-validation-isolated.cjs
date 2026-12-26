/** Isolated local execution only. Never reads .env or reuses application containers. */
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const runId = `p0-${randomUUID().slice(0, 8)}`;
const output = path.join(root, 'tmp', runId);
fs.mkdirSync(output, { recursive: true });
const postgres = `easyhe-qa-${runId}-pg`;
const redis = `easyhe-qa-${runId}-redis`;
const created = [];
const summary = { runId, startedAt: new Date().toISOString(), phases: [], containers: [postgres, redis] };

function run(label, executable, args, env = process.env, timeout = 180000) {
  const result = spawnSync(executable, args, {
    cwd: root, env, encoding: 'utf8', timeout, maxBuffer: 24 * 1024 * 1024,
  });
  fs.writeFileSync(path.join(output, `${label}.log`), `${result.stdout || ''}\n${result.stderr || ''}`);
  summary.phases.push({ label, exitCode: result.status, error: result.error?.code });
  fs.writeFileSync(path.join(output, 'summary.json'), JSON.stringify(summary, null, 2));
  console.log(`${label}: ${result.status ?? result.error?.code}`);
  return result;
}
function required(label, executable, args, env, timeout) {
  const result = run(label, executable, args, env, timeout);
  if (result.status !== 0) throw new Error(`${label} failed; see isolated log`);
  return result.stdout.trim();
}
function start(name, image, port, extra) {
  required(`start-${port}`, 'docker', ['run', '-d', '--name', name,
    '-p', `127.0.0.1::${port}`, ...extra, image]);
  created.push(name);
  const binding = required(`port-${port}`, 'docker', ['port', name, `${port}/tcp`]);
  return Number(binding.split(':').at(-1));
}

try {
  const pgPort = start(postgres, 'postgres:17-alpine', 5432,
    ['-e', 'POSTGRES_USER=qa', '-e', 'POSTGRES_PASSWORD=isolated-qa-only', '-e', 'POSTGRES_DB=qa']);
  const redisPort = start(redis, 'redis:7.4-alpine', 6379, []);
  let ready = false;
  for (let i = 0; i < 30; i++) {
    const probe = spawnSync('docker', ['exec', postgres, 'pg_isready', '-U', 'qa', '-d', 'qa'], { encoding: 'utf8' });
    if (probe.status === 0) { ready = true; break; }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
  }
  if (!ready) throw new Error('Isolated PostgreSQL not ready');
  const env = {
    ...process.env, NODE_ENV: 'test', TZ: 'Asia/Shanghai', APP_TIMEZONE: 'Asia/Shanghai',
    DATABASE_URL: `postgresql://qa:isolated-qa-only@127.0.0.1:${pgPort}/qa?schema=public`,
    REDIS_HOST: '127.0.0.1', REDIS_PORT: String(redisPort), REDIS_PASSWORD: '', REDIS_DB: '0',
    QUEUE_PREFIX: runId, OUTBOX_POLL_INTERVAL_MS: '1000', OUTBOX_BATCH_SIZE: '50',
    OUTBOX_LOCK_TIMEOUT_MS: '60000', OUTBOX_MAX_ATTEMPTS: '5',
    WECHAT_CONTENT_SAFETY_MODE: 'sandbox', WECHAT_NOTIFICATION_MODE: 'unavailable',
    WECHAT_APP_ID: 'qa-local-app', WECHAT_APP_SECRET: 'qa-local-not-a-real-secret',
    AUTH_TOKEN_PEPPER: 'qa-only-auth-pepper-000000000000000000000000',
    PHONE_HASH_PEPPER: 'qa-only-phone-pepper-00000000000000000000000',
    SIGNIN_QR_SECRET: 'qa-only-signin-secret-000000000000000000000',
    PHONE_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
    CONTENT_SAFETY_DRAFT_KEY: Buffer.alloc(32, 2).toString('base64'),
    COS_MODE: 'local', LOCAL_STORAGE_ROOT: `tmp/${runId}/storage`,
    QA_P0_ISOLATED: '1', QA_P0_EVIDENCE_DIR: output,
  };
  summary.dependencies = { postgres: '17-alpine', redis: '7.4-alpine', pgPort, redisPort };
  const prisma = path.join(root, 'node_modules/prisma/build/index.js');
  const migration = run('migrate-deploy', process.execPath, [prisma, 'migrate', 'deploy'], env);
  if (migration.status !== 0) {
    summary.schemaFallback = true;
    required('schema-push', process.execPath, [prisma, 'db', 'push', '--skip-generate'], env);
  }
  const suites = [
    'test/auth.api.e2e.spec.ts', 'test/idor-matrix.api.e2e.spec.ts',
    'test/auth.integration.spec.ts', 'test/idor-matrix.integration.spec.ts',
    'test/checkin.integration.spec.ts', 'test/checkin-lifecycle.integration.spec.ts',
    'test/group-management.integration.spec.ts', 'test/group-dissolve-checkin.integration.spec.ts',
    'test/plan.integration.spec.ts', 'test/export.integration.spec.ts',
    'test/outbox.integration.spec.ts',
  ];
  run('core-tests', process.execPath, [path.join(root, 'node_modules/jest/bin/jest.js'),
    '--runInBand', '--runTestsByPath', ...suites, '--json', `--outputFile=${path.join(output, 'core-tests.json')}`], env, 300000);
  run('risk-reproduction', process.execPath, [path.join(root, 'node_modules/jest/bin/jest.js'),
    '--runInBand', '--runTestsByPath', 'test/p0-risk-reproduction.integration.spec.ts',
    '--json', `--outputFile=${path.join(output, 'risk-reproduction.json')}`], env, 120000);
} catch (error) {
  summary.blocker = error.message;
  console.log(`BLOCKED: ${error.message}`);
} finally {
  for (const name of created.reverse()) run(`cleanup-${name}`, 'docker', ['rm', '-f', '-v', name]);
  summary.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(output, 'summary.json'), JSON.stringify(summary, null, 2));
  console.log(`Evidence: ${output}`);
}
process.exitCode = summary.blocker || summary.phases.some(p => p.exitCode !== 0) ? 1 : 0;
