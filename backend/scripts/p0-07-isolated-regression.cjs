/* Real PostgreSQL race tests. This script creates its own throwaway container;
 * it never accepts an existing database URL, mounts business volumes, or loads .env.
 * Run: node scripts/p0-07-isolated-regression.cjs [--baseline]
 */
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { mkdtempSync, writeFileSync, readFileSync, unlinkSync, rmdirSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const name = `easyhe-p0-07-${randomUUID()}`;
const taskDir = mkdtempSync(path.join(tmpdir(), 'easyhe-p0-07-'));
const emptyEnv = path.join(taskDir, 'empty.env');
writeFileSync(emptyEnv, '');
const baseline = process.argv.includes('--baseline');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const docker = (...args) =>
  execFileSync('docker', args, {
    encoding: 'utf8',
    timeout: 30000,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
const outcome = (promise) =>
  promise.then(
    (value) => ({ ok: true, value }),
    (error) => ({ ok: false, error }),
  );
let db;
let created = false;
let failures = 0;
let passed = 0;

async function test(label, run) {
  try {
    await run();
    passed++;
    console.log(`PASS ${label}`);
  } catch (error) {
    failures++;
    console.error(`FAIL ${label}: ${error.code || error.message}`);
    if (error.meta) console.error(JSON.stringify(error.meta));
  }
}

async function main() {
  const endpoint = docker('context', 'inspect', '--format', '{{.Endpoints.docker.Host}}');
  assert.ok(
    endpoint.startsWith('npipe:') || endpoint.startsWith('unix:'),
    'Only a local Docker daemon is allowed',
  );
  docker('image', 'inspect', 'postgres:16-alpine', '--format', '{{.Id}}'); // cached image only
  docker(
    'run',
    '--detach',
    '--rm',
    '--pull',
    'never',
    '--name',
    name,
    '--label',
    'easyhe-test=p0-07',
    '-e',
    'POSTGRES_HOST_AUTH_METHOD=trust',
    '-e',
    'POSTGRES_DB=p0_07',
    '-p',
    '127.0.0.1::5432',
    'postgres:16-alpine',
  );
  created = true;
  const deadline = Date.now() + 20000;
  while (true) {
    try {
      docker('exec', name, 'pg_isready', '-U', 'postgres', '-d', 'p0_07');
      break;
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      await delay(100);
    }
  }
  const address = docker('port', name, '5432/tcp');
  assert.match(address, /^127\.0\.0\.1:\d+$/);
  const databaseUrl = `postgresql://postgres@${address}/p0_07?schema=public&connection_limit=8`;
  // All child commands and Prisma clients are pinned to the newly created container.
  process.env.DATABASE_URL = databaseUrl;
  process.env.DOTENV_CONFIG_PATH = emptyEnv;
  const cli = path.join(root, 'node_modules/prisma/build/index.js');
  execFileSync(
    process.execPath,
    [cli, 'migrate', 'deploy', '--schema', path.join(root, 'prisma/schema.prisma')],
    {
      cwd: root,
      env: { ...process.env },
      encoding: 'utf8',
      timeout: 60000,
    },
  );
  execFileSync(
    process.execPath,
    [cli, 'migrate', 'status', '--schema', path.join(root, 'prisma/schema.prisma')],
    {
      cwd: root,
      env: { ...process.env },
      encoding: 'utf8',
      timeout: 60000,
    },
  );
  require('ts-node/register/transpile-only');
  // An explicit datasourceUrl alone does not disable generated-client .env lookup.
  // Disable environment discovery in memory before the client is loaded.
  const Module = require('node:module');
  const generatedClient = path.join(root, 'node_modules/.prisma/client/index.js');
  const originalJsLoader = Module._extensions['.js'];
  Module._extensions['.js'] = (module, filename) => {
    if (path.resolve(filename) !== generatedClient) return originalJsLoader(module, filename);
    const source = readFileSync(filename, 'utf8');
    assert.ok(source.includes('warnEnvConflicts({'), 'Unsupported generated client layout');
    module._compile(
      source.replace('warnEnvConflicts({', 'config.relativeEnvPaths = {};\nwarnEnvConflicts({'),
      filename,
    );
  };
  if (baseline) {
    // Only these two files were clean at task entry. Load their old code in memory;
    // never restore/overwrite working-tree files containing earlier user changes.
    const Module = require('node:module');
    const ts = require('typescript');
    for (const relative of [
      'src/modules/notification/notification.gateway.ts',
      'src/modules/notification/notification.service.ts',
      'src/modules/notification/notification.worker.ts',
    ]) {
      const filename = path.join(root, relative);
      const source = execFileSync('git', ['show', `HEAD:${relative}`], {
        cwd: root,
        encoding: 'utf8',
      });
      const compiled = ts.transpileModule(source, {
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.CommonJS,
          experimentalDecorators: true,
          emitDecoratorMetadata: true,
          esModuleInterop: true,
        },
      });
      const module = new Module(filename, require.main);
      module.filename = filename;
      module.paths = Module._nodeModulePaths(path.dirname(filename));
      require.cache[filename] = module;
      module._compile(compiled.outputText, filename);
    }
  }
  const { PrismaClient } = require('@prisma/client');
  Module._extensions['.js'] = originalJsLoader;
  db = new PrismaClient({ datasourceUrl: databaseUrl });
  await db.$connect();
  assert.equal((await db.$queryRaw`SELECT current_database() AS name`)[0].name, 'p0_07');

  const { NotificationGateway } = require('../src/modules/notification/notification.gateway');
  const { NotificationService } = require('../src/modules/notification/notification.service');
  const { NotificationWorker } = require('../src/modules/notification/notification.worker');
  const { AuditService } = require('../src/infrastructure/audit/audit.service');
  const { Logger } = require('@nestjs/common');
  const logRows = [];
  Logger.prototype.log = (value) => logRows.push(value);
  Logger.prototype.warn = (value) => logRows.push(value);
  const config = {
    get: (key) =>
      ({
        WECHAT_APP_ID: 'test-app',
        WECHAT_APP_SECRET: 'fake-test-secret',
        WECHAT_SHARE_ENV_VERSION: 'release',
      })[key],
  };
  process.env.WECHAT_NOTIFICATION_MODE = 'live';
  const audit = new AuditService(db);
  let payload = { errcode: 0 };
  let sendCalls = 0;
  let sendHook;
  // Never use the real fetch implementation: unexpected URLs fail locally.
  global.fetch = async (url) => {
    const address = new URL(String(url));
    assert.equal(address.hostname, 'api.weixin.qq.com');
    if (address.pathname === '/cgi-bin/token')
      return new Response(JSON.stringify({ access_token: 'fake-token-only', expires_in: 7200 }));
    assert.equal(address.pathname, '/cgi-bin/message/subscribe/send');
    sendCalls++;
    if (sendHook) return sendHook();
    return new Response(JSON.stringify(payload));
  };
  const gateway = () => new NotificationGateway(config, db);
  const service = (client = db, gw = gateway(), sink = audit) =>
    new NotificationService(client, sink, gw);
  const result = async (work) => {
    try {
      return { ok: true, value: await work };
    } catch (error) {
      return { ok: false, error };
    }
  };
  async function fixture(available = 3) {
    sendCalls = 0;
    sendHook = undefined;
    payload = { errcode: 0 };
    logRows.length = 0;
    const user = await db.user.create({ data: { openid: `test-openid-${randomUUID()}` } });
    const template = `p007-${randomUUID()}`;
    process.env.WECHAT_REMINDER_TEMPLATE_ID = template;
    await db.$executeRaw`INSERT INTO wechat_subscription_grants (user_id,template_id,grant_status,available_count)
      VALUES (${user.id}::uuid,${template},'ACCEPT',${available})`;
    return { userId: user.id, template, key: randomUUID() };
  }
  const quota = async (f) =>
    (
      await db.$queryRaw`SELECT available_count,reserved_count FROM wechat_subscription_grants
    WHERE user_id=${f.userId}::uuid AND template_id=${f.template}`
    )[0];
  const receipt = async (f) =>
    (
      await db.$queryRaw`SELECT delivery_status,delivery_code,delivery_available_count
    FROM wechat_subscription_receipts WHERE user_id=${f.userId}::uuid AND request_key=${`test-send:${f.key}`}`
    )[0];

  await test('a malformed WeChat response cannot be marked as SENT', async () => {
    const f = await fixture();
    payload = {};
    const response = await gateway().sendProbe({ userId: f.userId, templateId: f.template });
    assert.deepEqual(response, { kind: 'UNKNOWN', code: 'WECHAT_RESPONSE_INVALID' });
  });
  await test('a failed diagnostic send replays its real failure without another gateway call', async () => {
    const f = await fixture();
    payload = { errcode: 43101 };
    const first = await service().testSend(f.userId, f.key, 'req_first');
    const second = await service().testSend(f.userId, f.key, 'req_replay');
    assert.equal(first.status, 'FAILED');
    assert.deepEqual(second, first);
    assert.equal(sendCalls, 1);
  });
  if (baseline) return;

  for (const [status, response, available, reserved] of [
    ['SENT', { errcode: 0 }, 2, 0],
    ['FAILED', { errcode: 43101 }, 3, 0],
    ['RETRY', { errcode: 45009 }, 3, 0],
    ['UNKNOWN', {}, 3, 1],
  ])
    await test(`diagnostic ${status} is persisted, accounted once and replayed after a fresh service instance`, async () => {
      const f = await fixture();
      payload = response;
      const first = await service().testSend(f.userId, f.key, 'req_status');
      assert.equal(first.status, status);
      assert.deepEqual(await quota(f), { available_count: available, reserved_count: reserved });
      const stored = await receipt(f);
      assert.equal(stored.delivery_status, status);
      assert.equal(stored.delivery_code, first.code);
      assert.equal(stored.delivery_available_count, first.availableCount);
      await db.$executeRaw`UPDATE wechat_subscription_grants SET available_count=available_count+5 WHERE user_id=${f.userId}::uuid`;
      const replay = await service().testSend(f.userId, f.key, 'req_restarted_service');
      assert.deepEqual(replay, first);
      assert.equal(sendCalls, 1);
      assert.equal((await quota(f)).available_count, available + 5);
      assert.equal(
        await db.auditLog.count({
          where: { actorId: f.userId, action: 'WECHAT_SUBSCRIPTION_TEST_SEND' },
        }),
        1,
      );
    });
  await test('concurrent same-key requests see UNKNOWN while in flight, then the actual persisted result', async () => {
    const f = await fixture();
    const entered = deferred();
    const release = deferred();
    sendHook = async () => {
      entered.resolve();
      await release.promise;
      return new Response('{"errcode":0}');
    };
    const first = result(service().testSend(f.userId, f.key, 'req_inflight_first'));
    await entered.promise;
    let concurrent;
    try {
      concurrent = await service().testSend(f.userId, f.key, 'req_inflight_second');
      assert.equal(concurrent.status, 'UNKNOWN');
      assert.equal(concurrent.code, 'DELIVERY_IN_PROGRESS');
      assert.equal(sendCalls, 1);
      assert.equal((await quota(f)).reserved_count, 1);
    } finally {
      release.resolve();
    }
    const completed = await first;
    assert.equal(completed.ok, true);
    assert.equal(completed.value.status, 'SENT');
    assert.deepEqual(
      await service().testSend(f.userId, f.key, 'req_inflight_final'),
      completed.value,
    );
    assert.equal(sendCalls, 1);
    assert.deepEqual(await quota(f), { available_count: 2, reserved_count: 0 });
  });
  await test('a legacy receipt with no delivery evidence remains UNKNOWN and never resends', async () => {
    const f = await fixture();
    await db.$executeRaw`INSERT INTO wechat_subscription_receipts (id,user_id,template_id,request_key,grant_status)
      VALUES (${randomUUID()}::uuid,${f.userId}::uuid,${f.template},${`test-send:${f.key}`},'ACCEPT')`;
    const response = await service().testSend(f.userId, f.key, 'req_legacy');
    assert.equal(response.status, 'UNKNOWN');
    assert.equal(response.code, 'LEGACY_RESULT_UNAVAILABLE');
    assert.equal((await receipt(f)).delivery_status, 'UNKNOWN');
    assert.equal(sendCalls, 0);
  });
  await test('a crash after claiming a probe cannot turn its receipt into SENT', async () => {
    const f = await fixture();
    await db.$executeRaw`UPDATE wechat_subscription_grants SET reserved_count=1 WHERE user_id=${f.userId}::uuid`;
    await db.$executeRaw`INSERT INTO wechat_subscription_receipts
      (id,user_id,template_id,request_key,grant_status,delivery_status,delivery_code,delivery_available_count)
      VALUES (${randomUUID()}::uuid,${f.userId}::uuid,${f.template},${`test-send:${f.key}`},'ACCEPT','SENDING','DELIVERY_IN_PROGRESS',2)`;
    const response = await service().testSend(f.userId, f.key, 'req_crash_replay');
    assert.equal(response.status, 'UNKNOWN');
    assert.equal(sendCalls, 0);
    assert.equal((await quota(f)).reserved_count, 1);
  });
  await test('a failed finalization cannot double-send or falsely confirm an external success on replay', async () => {
    const f = await fixture();
    let txCount = 0;
    const client = new Proxy(db, {
      get(target, property) {
        if (property === '$transaction')
          return (...args) => {
            if (++txCount === 2) throw new Error('finalization unavailable');
            return target.$transaction(...args);
          };
        const value = target[property];
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    assert.equal(
      (await result(service(client).testSend(f.userId, f.key, 'req_uncommitted_result'))).ok,
      false,
    );
    const response = await service().testSend(f.userId, f.key, 'req_uncertain_replay');
    assert.equal(response.status, 'UNKNOWN');
    assert.equal(sendCalls, 1);
    assert.deepEqual(await quota(f), { available_count: 3, reserved_count: 1 });
  });
  await test('server template changes/removal do not alter an already recorded diagnostic result', async () => {
    const f = await fixture();
    payload = { errcode: 43101 };
    const first = await service().testSend(f.userId, f.key, 'req_template_first');
    for (const template of ['changed-template', '']) {
      process.env.WECHAT_REMINDER_TEMPLATE_ID = template;
      assert.deepEqual(await service().testSend(f.userId, f.key, 'req_template_replay'), first);
    }
    assert.equal(sendCalls, 1);
  });
  await test('an empty quota creates no receipt and does not reach the gateway', async () => {
    const f = await fixture(0);
    const response = await result(service().testSend(f.userId, f.key, 'req_no_quota'));
    assert.equal(response.ok, false);
    assert.equal(response.error.code, 'VALIDATION_FAILED');
    assert.equal(await receipt(f), undefined);
    assert.equal(sendCalls, 0);
  });
  await test('an 80-character public key fits the persisted internal test-send key', async () => {
    const f = await fixture();
    f.key = 'k'.repeat(80);
    const response = await service().testSend(f.userId, f.key, 'req_long_key');
    assert.equal(response.status, 'SENT');
    assert.deepEqual(await service().testSend(f.userId, f.key, 'req_long_replay'), response);
    assert.equal(sendCalls, 1);
  });

  const workerNow = new Date('2026-11-18T11:30:00Z');
  async function workerFixture() {
    const f = await fixture();
    const activity = await db.activity.create({
      data: {
        ownerId: f.userId,
        type: 'CHECKIN',
        title: 'isolated notification',
        status: 'PUBLISHED',
        timezone: 'Asia/Shanghai',
        startAt: new Date('2026-11-17T00:00:00Z'),
        publishedAt: new Date('2026-11-17T00:00:00Z'),
        members: {
          create: {
            userId: f.userId,
            status: 'ACTIVE',
            joinedAt: new Date('2026-11-17T00:00:00Z'),
          },
        },
        rule: {
          create: {
            frequencyType: 'DAILY',
            dailyStartTime: '18:00',
            dailyEndTime: '20:00',
            contentRule: {
              text: { enabled: true, required: false, maxLength: 100 },
              minimumContentTypes: 1,
            },
          },
        },
      },
    });
    await db.$executeRaw`INSERT INTO activity_reminder_settings (activity_id,incomplete_reminder_enabled,updated_by) VALUES (${activity.id}::uuid,true,${f.userId}::uuid)`;
    await db.$executeRaw`UPDATE wechat_subscription_grants SET reserved_count=1 WHERE user_id=${f.userId}::uuid`;
    const id = randomUUID();
    await db.$executeRaw`INSERT INTO notification_intents (id,purpose,activity_id,user_id,business_date,template_id,trigger_at,expires_at,next_attempt_at)
      VALUES (${id}::uuid,'INCOMPLETE_REMINDER',${activity.id}::uuid,${f.userId}::uuid,'2026-11-18'::date,${f.template},${workerNow},${new Date('2026-11-18T12:00:00Z')},${workerNow})`;
    const worker = new NotificationWorker(db, config, gateway(), {
      recoverStaleReservations: async () => 0,
    });
    const row = async () =>
      (await db.$queryRaw`SELECT * FROM notification_intents WHERE id=${id}::uuid`)[0];
    return { ...f, id, worker, row };
  }
  await test('a malformed scheduled-send response becomes UNKNOWN, retaining reservation and preventing automatic replay', async () => {
    const f = await workerFixture();
    payload = {};
    await f.worker.deliver(await f.row(), workerNow);
    assert.equal((await f.row()).status, 'UNKNOWN');
    assert.equal((await quota(f)).reserved_count, 1);
    await f.worker.deliver(await f.row(), workerNow);
    assert.equal(sendCalls, 1);
  });
  await test('a retry followed by confirmation clears its old failure code and consumes quota once', async () => {
    const f = await workerFixture();
    payload = { errcode: 45009 };
    await f.worker.deliver(await f.row(), workerNow);
    assert.equal((await f.row()).status, 'PENDING');
    assert.equal((await quota(f)).reserved_count, 1);
    payload = { errcode: 0 };
    await f.worker.deliver(await f.row(), new Date(workerNow.getTime() + 30000));
    const row = await f.row();
    assert.equal(row.status, 'SENT');
    assert.equal(row.error_code, null);
    assert.equal(row.attempts, 2);
    assert.deepEqual(await quota(f), { available_count: 2, reserved_count: 0 });
  });
  await test('retry exhaustion persists DEAD_LETTER and scan/replay cannot fabricate SENT', async () => {
    const f = await workerFixture();
    payload = { errcode: 45011 };
    let now = workerNow;
    for (let attempt = 0; attempt < 5; attempt++) {
      await f.worker.deliverPending(now);
      const row = await f.row();
      if (row.status === 'PENDING') {
        assert.equal(row.next_attempt_at.getTime() - now.getTime(), 30000 * 2 ** attempt);
        now = row.next_attempt_at;
      }
    }
    assert.equal((await f.row()).status, 'DEAD_LETTER');
    assert.equal(sendCalls, 5);
    assert.deepEqual(await quota(f), { available_count: 3, reserved_count: 0 });
    await f.worker.deliver(await f.row(), workerNow);
    await f.worker.deliverPending(workerNow);
    assert.equal((await f.row()).status, 'DEAD_LETTER');
    assert.equal(sendCalls, 5);
    assert.equal(
      logRows.some((row) => row?.event === 'notification_sent'),
      false,
    );
  });
  await test('a late confirmed response does not emit SENT logs or debit quota after the sending lease expired', async () => {
    const f = await workerFixture();
    sendHook = async () => {
      await db.$executeRaw`UPDATE notification_intents SET status='UNKNOWN',error_code='LEASE_EXPIRED' WHERE id=${f.id}::uuid`;
      return new Response('{"errcode":0}');
    };
    await f.worker.deliver(await f.row(), workerNow);
    assert.equal((await f.row()).status, 'UNKNOWN');
    assert.equal((await quota(f)).reserved_count, 1);
    assert.equal(
      logRows.some((row) => row?.event === 'notification_sent'),
      false,
    );
  });

  await test('diagnostic result failure rolls back the quota update in the same PostgreSQL transaction', async () => {
    const f = await fixture();
    const client = new Proxy(db, {
      get(target, property) {
        if (property === '$transaction')
          return (fn, options) =>
            target.$transaction(async (tx) => {
              const wrapped = new Proxy(tx, {
                get(transaction, key) {
                  if (key === '$executeRaw')
                    return (...args) => {
                      const sql = args[0].join('?');
                      if (
                        sql.includes('UPDATE wechat_subscription_receipts') &&
                        sql.includes('SET delivery_status=')
                      )
                        throw new Error('result persistence failed');
                      return transaction.$executeRaw(...args);
                    };
                  const value = transaction[key];
                  return typeof value === 'function' ? value.bind(transaction) : value;
                },
              });
              return fn(wrapped);
            }, options);
        const value = target[property];
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const response = await result(service(client).testSend(f.userId, f.key, 'req_atomic_failure'));
    assert.equal(response.ok, false);
    assert.deepEqual(await quota(f), { available_count: 3, reserved_count: 1 });
    assert.equal((await receipt(f)).delivery_status, 'SENDING');
    assert.equal(
      (await service().testSend(f.userId, f.key, 'req_atomic_replay')).status,
      'UNKNOWN',
    );
    assert.equal(sendCalls, 1);
  });
  await test('worker commit failure cannot announce SENT when its result transaction rolls back', async () => {
    const f = await workerFixture();
    let transactions = 0;
    const client = new Proxy(db, {
      get(target, property) {
        if (property === '$transaction')
          return (fn, options) => {
            const number = ++transactions;
            return target.$transaction(async (tx) => {
              const value = await fn(tx);
              if (number === 2) throw new Error('simulated commit failure');
              return value;
            }, options);
          };
        const value = target[property];
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const worker = new NotificationWorker(client, config, gateway(), {});
    assert.equal((await result(worker.deliver(await f.row(), workerNow))).ok, false);
    assert.equal((await f.row()).status, 'SENDING');
    assert.deepEqual(await quota(f), { available_count: 3, reserved_count: 1 });
    assert.equal(
      logRows.some((row) => row?.event === 'notification_sent'),
      false,
    );
  });
  await test('the same public key is isolated between users and normal subscription receipts still work', async () => {
    const first = await fixture();
    const second = await fixture();
    second.key = first.key;
    process.env.WECHAT_REMINDER_TEMPLATE_ID = first.template;
    assert.equal(
      (await service().testSend(first.userId, first.key, 'req_user_one')).status,
      'SENT',
    );
    process.env.WECHAT_REMINDER_TEMPLATE_ID = second.template;
    assert.equal(
      (await service().testSend(second.userId, second.key, 'req_user_two')).status,
      'SENT',
    );
    assert.equal(sendCalls, 2);
    const granted = await service().recordSubscription(
      first.userId,
      { templateId: first.template, grantStatus: 'ACCEPT' },
      randomUUID(),
      'req_subscription',
    );
    assert.equal(granted.availableCount, 3);
    assert.equal((await receipt(first)).delivery_status, 'SENT');
    assert.equal((await receipt(second)).delivery_status, 'SENT');
  });
  await test('result constraints and rollback guard reject inconsistent evidence and key truncation', async () => {
    const f = await fixture();
    const invalid = await result(db.$executeRaw`INSERT INTO wechat_subscription_receipts
      (id,user_id,template_id,request_key,grant_status,delivery_status,delivery_code,delivery_available_count)
      VALUES (${randomUUID()}::uuid,${f.userId}::uuid,${f.template},'invalid-result','ACCEPT','SENT','WECHAT_ERROR',1)`);
    assert.equal(invalid.ok, false);
    const down = readFileSync(
      path.join(root, 'prisma/rollbacks/20261221130000_notification_test_send_results.down.sql'),
      'utf8',
    );
    const up = readFileSync(
      path.join(
        root,
        'prisma/migrations/20261221130000_notification_test_send_results/migration.sql',
      ),
      'utf8',
    );
    const sql = (input) =>
      execFileSync(
        'docker',
        ['exec', '-i', name, 'psql', '-U', 'postgres', '-d', 'p0_07', '-v', 'ON_ERROR_STOP=1'],
        { input, encoding: 'utf8', timeout: 10000, stdio: ['pipe', 'pipe', 'pipe'] },
      );
    assert.throws(() => sql(down), /Command failed/);
    await db.$queryRaw`SELECT delivery_status FROM wechat_subscription_receipts LIMIT 1`;
    await db.$executeRaw`DELETE FROM wechat_subscription_receipts WHERE length(request_key)>80`;
    sql(down);
    const columns =
      await db.$queryRaw`SELECT column_name FROM information_schema.columns WHERE table_name='wechat_subscription_receipts' AND column_name='delivery_status'`;
    assert.equal(columns.length, 0);
    sql(up);
    await db.$queryRaw`SELECT delivery_status FROM wechat_subscription_receipts LIMIT 1`;
  });
}

main()
  .catch((error) => {
    failures++;
    console.error(error.message);
  })
  .finally(async () => {
    if (db) await db.$disconnect();
    if (created) {
      // Only remove the uniquely named, labelled container created by this process.
      assert.match(name, /^easyhe-p0-07-[0-9a-f-]+$/);
      assert.equal(
        docker('inspect', name, '--format', '{{index .Config.Labels "easyhe-test"}}'),
        'p0-07',
      );
      docker('rm', '--force', '--volumes', name);
      console.log('CLEANUP isolated container and anonymous volume removed');
    }
    unlinkSync(emptyEnv);
    rmdirSync(taskDir);
    console.log(`${baseline ? 'BASELINE' : 'CURRENT'} passed=${passed} failed=${failures}`);
    process.exitCode = failures ? 1 : 0;
  });
