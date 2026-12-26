/* Real PostgreSQL race tests. This script creates its own throwaway container;
 * it never accepts an existing database URL, mounts business volumes, or loads .env.
 * Run: node scripts/p0-06-isolated-regression.cjs [--baseline]
 */
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { mkdtempSync, writeFileSync, readFileSync, unlinkSync, rmdirSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const name = `easyhe-p0-06-${randomUUID()}`;
const taskDir = mkdtempSync(path.join(tmpdir(), 'easyhe-p0-06-'));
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
    'easyhe-test=p0-06',
    '-e',
    'POSTGRES_HOST_AUTH_METHOD=trust',
    '-e',
    'POSTGRES_DB=p0_06',
    '-p',
    '127.0.0.1::5432',
    'postgres:16-alpine',
  );
  created = true;
  const deadline = Date.now() + 20000;
  while (true) {
    try {
      docker('exec', name, 'pg_isready', '-U', 'postgres', '-d', 'p0_06');
      break;
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      await delay(100);
    }
  }
  const address = docker('port', name, '5432/tcp');
  assert.match(address, /^127\.0\.0\.1:\d+$/);
  const databaseUrl = `postgresql://postgres@${address}/p0_06?schema=public&connection_limit=8`;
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
      'src/modules/auth/account-deletion.service.ts',
      'src/modules/platform/platform-role.service.ts',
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
  assert.equal((await db.$queryRaw`SELECT current_database() AS name`)[0].name, 'p0_06');

  const { AccountDeletionService } = require('../src/modules/auth/account-deletion.service');
  const { PlatformRoleService } = require('../src/modules/platform/platform-role.service');
  const { GroupService } = require('../src/modules/group/group.service');
  const { GroupManagementService } = require('../src/modules/group/group-management.service');
  const { AuditService } = require('../src/infrastructure/audit/audit.service');
  const { OutboxService } = require('../src/infrastructure/outbox/outbox.service');
  const audit = new AuditService(db);
  const outbox = new OutboxService(db);
  const safety = { assertTextAllowed: async () => undefined }; // no external WeChat calls
  const avatars = {
    present: async () => null,
    presentMany: async (values) => values.map(() => null),
  };
  const services = (client = db, auditSink = audit, outboxSink = outbox) => {
    const groups = new GroupService(client, auditSink, outboxSink, avatars, safety);
    return {
      deletion: new AccountDeletionService(client, auditSink, outboxSink),
      roles: new PlatformRoleService(client, auditSink),
      groups,
      management: new GroupManagementService(client, groups, auditSink, outboxSink, {}, safety),
    };
  };
  const user = (status) =>
    db.user.create({ data: { openid: `p006-${randomUUID()}`, status: status || 'ACTIVE' } });
  async function fixture(kind) {
    const actor = await user();
    const target = await user();
    await db.platformUserRole.create({ data: { userId: actor.id, role: 'PLATFORM_SUPER' } });
    let group;
    if (kind !== 'create') {
      group = await db.group.create({ data: { ownerId: actor.id, name: 'isolated test' } });
      await db.groupMember.create({ data: { groupId: group.id, userId: actor.id, role: 'OWNER' } });
      await db.groupMember.create({
        data: { groupId: group.id, userId: target.id, role: 'MEMBER' },
      });
    }
    return { actor, target, group };
  }
  function writeIdentity(svc, kind, f) {
    const requestId = `req_${randomUUID()}`;
    if (kind === 'platform')
      return svc.roles.grant(f.actor.id, f.target.id, 'PLATFORM_SUPPORT', requestId);
    if (kind === 'admin')
      return svc.management.setAdmin(f.actor.id, f.group.id, f.target.id, true, requestId);
    if (kind === 'owner')
      return svc.management.transfer(f.actor.id, f.group.id, f.target.id, true, requestId);
    return svc.groups.create(
      f.target.id,
      { name: 'isolated new circle' },
      requestId,
      `p006-${randomUUID()}`,
    );
  }
  // Instrument only timing: all service SQL, business writes, audit and outbox are real.
  function gatedClient({ pauseAfterUserLock = false, pauseBeforeTransaction = false } = {}) {
    const reached = deferred();
    const release = deferred();
    const started = deferred();
    let paused = false;
    const client = new Proxy(db, {
      get(target, prop) {
        if (prop === '$transaction')
          return async (fn, options) => {
            if (pauseBeforeTransaction) {
              reached.resolve();
              await release.promise;
            }
            return db.$transaction(
              async (tx) => {
                const [{ pid }] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
                started.resolve(pid);
                const wrapped = new Proxy(tx, {
                  get(transaction, key) {
                    if (key === '$queryRaw')
                      return async (...args) => {
                        const result = await transaction.$queryRaw(...args);
                        const sql = Array.isArray(args[0]) ? args[0].join('?') : args[0].sql;
                        if (
                          pauseAfterUserLock &&
                          !paused &&
                          /FROM users/.test(sql) &&
                          /FOR UPDATE/.test(sql)
                        ) {
                          paused = true;
                          reached.resolve();
                          await release.promise;
                        }
                        return result;
                      };
                    const value = transaction[key];
                    return typeof value === 'function' ? value.bind(transaction) : value;
                  },
                });
                return fn(wrapped);
              },
              { timeout: 15000, maxWait: 10000, ...options },
            );
          };
        const value = target[prop];
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    return { client, reached, release, started };
  }
  async function within(promise, label) {
    let timer;
    try {
      return await Promise.race([
        promise,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(`timeout: ${label}`)), 5000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  async function waitingOnLock(pid) {
    const end = Date.now() + 4000;
    while (Date.now() < end) {
      const rows =
        await db.$queryRaw`SELECT wait_event_type FROM pg_stat_activity WHERE pid=${pid}`;
      if (rows[0]?.wait_event_type === 'Lock') return;
      await delay(10);
    }
    throw new Error('second transaction did not wait on a PostgreSQL lock');
  }
  async function noDeletedManagers(targetId) {
    const rows = await db.$queryRaw`
      SELECT u.id FROM users u WHERE u.id=${targetId}::uuid AND u.status='DELETED'
      AND (EXISTS (SELECT 1 FROM platform_user_roles r WHERE r.user_id=u.id)
        OR EXISTS (SELECT 1 FROM group_members m JOIN groups g ON g.id=m.group_id
          WHERE m.user_id=u.id AND m.status='ACTIVE' AND m.role IN ('OWNER','ADMIN') AND g.status='ACTIVE')
        OR EXISTS (SELECT 1 FROM groups g WHERE g.owner_id=u.id AND g.status='ACTIVE'))`;
    assert.equal(rows.length, 0, 'DELETED user retained a management identity');
  }

  await test('deleted user cannot receive a platform role', async () => {
    const f = await fixture('platform');
    await services().deletion.confirm(f.target.id, true, 'req_delete_first');
    const result = await outcome(writeIdentity(services(), 'platform', f));
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'RESOURCE_NOT_FOUND');
    await noDeletedManagers(f.target.id);
  });
  await test('blockers are rechecked inside the transaction, not before it starts', async () => {
    const f = await fixture('admin');
    const gate = gatedClient({ pauseBeforeTransaction: true });
    const deletion = outcome(
      services(gate.client).deletion.confirm(f.target.id, true, 'req_late_admin'),
    );
    try {
      await within(gate.reached.promise, 'deletion transaction boundary');
      await writeIdentity(services(), 'admin', f);
    } finally {
      gate.release.resolve();
    }
    const result = await deletion;
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'ACCOUNT_DELETION_BLOCKED');
    assert.equal((await db.user.findUnique({ where: { id: f.target.id } })).status, 'ACTIVE');
    await noDeletedManagers(f.target.id);
  });
  if (baseline) return;

  for (const kind of ['platform', 'admin', 'owner', 'create']) {
    await test(`${kind}: identity writer wins; deletion waits and sees committed blocker`, async () => {
      const f = await fixture(kind);
      const writerGate = gatedClient({ pauseAfterUserLock: true });
      const deletionGate = gatedClient();
      const writer = outcome(writeIdentity(services(writerGate.client), kind, f));
      let deletion;
      try {
        await within(writerGate.reached.promise, 'identity lock');
        deletion = outcome(
          services(deletionGate.client).deletion.confirm(f.target.id, true, 'req_grant_wins'),
        );
        await waitingOnLock(await within(deletionGate.started.promise, 'deletion pid'));
      } finally {
        writerGate.release.resolve();
      }
      assert.equal((await writer).ok, true);
      const result = await deletion;
      assert.equal(result.ok, false);
      assert.equal(result.error.code, 'ACCOUNT_DELETION_BLOCKED');
      assert.equal((await db.user.findUnique({ where: { id: f.target.id } })).status, 'ACTIVE');
      await noDeletedManagers(f.target.id);
    });
    await test(`${kind}: deletion wins; identity writer waits and rejects deleted target`, async () => {
      const f = await fixture(kind);
      const deletionGate = gatedClient({ pauseAfterUserLock: true });
      const writerGate = gatedClient();
      const deletion = outcome(
        services(deletionGate.client).deletion.confirm(f.target.id, true, 'req_delete_wins'),
      );
      let writer;
      try {
        await within(deletionGate.reached.promise, 'deletion lock');
        writer = outcome(writeIdentity(services(writerGate.client), kind, f));
        // Group operations first run restoreExpired in a separate transaction. It has
        // no expired rows in this fixture; poll the actual target lock, not only tx start.
        const end = Date.now() + 4000;
        let waited = false;
        while (Date.now() < end) {
          const rows = await db.$queryRaw`SELECT 1 FROM pg_stat_activity
            WHERE datname='p0_06' AND wait_event_type='Lock' AND query LIKE '%FROM users%'`;
          if (rows.length) {
            waited = true;
            break;
          }
          await delay(10);
        }
        assert.equal(waited, true);
      } finally {
        deletionGate.release.resolve();
      }
      assert.equal((await deletion).ok, true);
      const result = await writer;
      assert.equal(result.ok, false);
      assert.equal(result.error.code, 'RESOURCE_NOT_FOUND');
      await noDeletedManagers(f.target.id);
    });
    await test(`${kind}: disabled target is never granted a management identity`, async () => {
      const f = await fixture(kind);
      await db.user.update({ where: { id: f.target.id }, data: { status: 'DISABLED' } });
      const result = await outcome(writeIdentity(services(), kind, f));
      assert.equal(result.ok, false);
      assert.equal(result.error.code, 'RESOURCE_NOT_FOUND');
    });
  }
  await test('parallel deletion confirmations return one stable result and one event/audit', async () => {
    const target = await user();
    const gate = gatedClient({ pauseAfterUserLock: true });
    const first = outcome(
      services(gate.client).deletion.confirm(target.id, true, 'req_parallel_one'),
    );
    let second;
    try {
      await within(gate.reached.promise, 'first confirmation lock');
      const waiter = gatedClient();
      second = outcome(
        services(waiter.client).deletion.confirm(target.id, true, 'req_parallel_two'),
      );
      await waitingOnLock(await within(waiter.started.promise, 'second confirmation pid'));
    } finally {
      gate.release.resolve();
    }
    const results = await Promise.all([first, second]);
    assert.equal(results[0].ok, true);
    assert.equal(results[1].ok, true);
    assert.deepEqual(results[0].value, results[1].value);
    assert.equal(
      await db.auditLog.count({ where: { targetId: target.id, action: 'AUTH_ACCOUNT_DELETED' } }),
      1,
    );
    assert.equal(
      await db.outboxEvent.count({
        where: { aggregateId: target.id, eventType: 'Auth.AccountDeleted' },
      }),
      1,
    );
  });
  await test('a stale preflight cannot authorize deletion after a platform role grant', async () => {
    const f = await fixture('platform');
    assert.equal((await services().deletion.preflight(f.target.id)).canDelete, true);
    await writeIdentity(services(), 'platform', f);
    const result = await outcome(
      services().deletion.confirm(f.target.id, true, 'req_stale_preflight'),
    );
    assert.equal(result.ok, false);
    assert.deepEqual(result.error.getResponse().details.blockers, ['PLATFORM_ROLE']);
  });
  await test('platform grant rechecks SUPER authority after its initial permission check', async () => {
    const f = await fixture('platform');
    const superUser = await user();
    await db.platformUserRole.create({ data: { userId: superUser.id, role: 'PLATFORM_SUPER' } });
    const gate = gatedClient({ pauseBeforeTransaction: true });
    const grant = outcome(writeIdentity(services(gate.client), 'platform', f));
    try {
      await within(gate.reached.promise, 'grant initial authorization');
      await services().roles.revoke(superUser.id, f.actor.id, 'PLATFORM_SUPER', 'req_revoke_actor');
    } finally {
      gate.release.resolve();
    }
    const result = await grant;
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'FORBIDDEN');
    assert.equal(await db.platformUserRole.count({ where: { userId: f.target.id } }), 0);
  });
  await test('role audit failure rolls back the grant', async () => {
    const f = await fixture('platform');
    const broken = {
      write: async () => {
        throw new Error('audit unavailable');
      },
    };
    const result = await outcome(writeIdentity(services(db, broken), 'platform', f));
    assert.equal(result.ok, false);
    assert.equal(await db.platformUserRole.count({ where: { userId: f.target.id } }), 0);
  });
  await test('transfer outbox failure rolls back both member roles and group owner', async () => {
    const f = await fixture('owner');
    const broken = {
      enqueue: async () => {
        throw new Error('outbox unavailable');
      },
    };
    const result = await outcome(writeIdentity(services(db, audit, broken), 'owner', f));
    assert.equal(result.ok, false);
    assert.equal((await db.group.findUnique({ where: { id: f.group.id } })).ownerId, f.actor.id);
    assert.equal(
      (
        await db.groupMember.findUnique({
          where: { groupId_userId: { groupId: f.group.id, userId: f.target.id } },
        })
      ).role,
      'MEMBER',
    );
    assert.equal(await db.groupManagementLog.count({ where: { groupId: f.group.id } }), 0);
  });
  await test('deletion audit failure rolls back anonymization and deletion events', async () => {
    const target = await user();
    const oldOpenid = target.openid;
    const broken = {
      write: async () => {
        throw new Error('audit unavailable');
      },
    };
    const result = await outcome(
      services(db, broken).deletion.confirm(target.id, true, 'req_delete_rollback'),
    );
    assert.equal(result.ok, false);
    const row = await db.user.findUnique({ where: { id: target.id } });
    assert.equal(row.status, 'ACTIVE');
    assert.equal(row.openid, oldOpenid);
    assert.equal(await db.outboxEvent.count({ where: { aggregateId: target.id } }), 0);
  });
  await test('expired memberships never reactivate a deleted legacy administrator', async () => {
    const f = await fixture('admin');
    await db.groupMember.update({
      where: { groupId_userId: { groupId: f.group.id, userId: f.target.id } },
      data: { role: 'ADMIN', status: 'DISABLED', disabledUntil: new Date(0) },
    });
    await db.user.update({ where: { id: f.target.id }, data: { status: 'DELETED' } });
    await services().groups.restoreExpired(f.group.id, f.actor.id);
    assert.equal(
      (
        await db.groupMember.findUnique({
          where: { groupId_userId: { groupId: f.group.id, userId: f.target.id } },
        })
      ).status,
      'DISABLED',
    );
    await noDeletedManagers(f.target.id);
  });
  await test('expired memberships for active users still restore normally', async () => {
    const f = await fixture('admin');
    await db.groupMember.update({
      where: { groupId_userId: { groupId: f.group.id, userId: f.target.id } },
      data: { status: 'DISABLED', disabledUntil: new Date(0) },
    });
    await services().groups.restoreExpired(f.group.id, f.actor.id);
    assert.equal(
      (
        await db.groupMember.findUnique({
          where: { groupId_userId: { groupId: f.group.id, userId: f.target.id } },
        })
      ).status,
      'ACTIVE',
    );
  });
  await test('open feedback assignment remains an in-transaction deletion blocker', async () => {
    const f = await fixture('platform');
    await db.feedbackTicket.create({
      data: {
        userId: f.actor.id,
        assigneeId: f.target.id,
        requestKey: randomUUID(),
        requestHash: '0'.repeat(64),
        category: 'BUG',
        status: 'OPEN',
        priority: 'P2',
        subject: 'isolated test',
        description: 'isolated test',
      },
    });
    const result = await outcome(
      services().deletion.confirm(f.target.id, true, 'req_open_assignment'),
    );
    assert.equal(result.ok, false);
    assert.deepEqual(result.error.getResponse().details.blockers, ['OPEN_FEEDBACK_ASSIGNEE']);
    assert.equal((await db.user.findUnique({ where: { id: f.target.id } })).status, 'ACTIVE');
  });
  await test('administrator and owner transfer retries retain existing idempotency', async () => {
    const f = await fixture('admin');
    await writeIdentity(services(), 'admin', f);
    await writeIdentity(services(), 'admin', f);
    assert.equal(
      await db.groupManagementLog.count({
        where: { groupId: f.group.id, action: 'ADMIN_GRANTED' },
      }),
      1,
    );
    await writeIdentity(services(), 'owner', f);
    await writeIdentity(services(), 'owner', f);
    assert.equal(
      await db.groupManagementLog.count({
        where: { groupId: f.group.id, action: 'OWNER_TRANSFERRED' },
      }),
      1,
    );
  });
  await test('opposite-direction role grants serialize without an inconsistent lock order', async () => {
    const f = await fixture('platform');
    await db.platformUserRole.create({ data: { userId: f.target.id, role: 'PLATFORM_SUPER' } });
    const results = await Promise.all([
      services().roles.grant(f.actor.id, f.target.id, 'PLATFORM_SUPPORT', 'req_order_one'),
      services().roles.grant(f.target.id, f.actor.id, 'PLATFORM_SUPPORT', 'req_order_two'),
    ]);
    assert.equal(results.length, 2);
    assert.equal(
      await db.platformUserRole.count({
        where: { userId: { in: [f.actor.id, f.target.id] }, role: 'PLATFORM_SUPPORT' },
      }),
      2,
    );
  });
  await test('uppercase target UUIDs remain valid while self-transfer remains forbidden', async () => {
    const f = await fixture('platform');
    await services().roles.grant(
      f.actor.id,
      f.target.id.toUpperCase(),
      'PLATFORM_SUPPORT',
      'req_uppercase',
    );
    const result = await outcome(
      services().management.transfer(
        f.actor.id,
        f.group.id,
        f.actor.id.toUpperCase(),
        true,
        'req_self',
      ),
    );
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'CONFLICT');
    assert.equal((await db.group.findUnique({ where: { id: f.group.id } })).ownerId, f.actor.id);
  });
  await test('unauthorized group members cannot distinguish deleted and active role targets', async () => {
    const f = await fixture('admin');
    const deleted = await user();
    await services().deletion.confirm(deleted.id, true, 'req_target_deleted');
    await db.groupMember.create({ data: { groupId: f.group.id, userId: deleted.id } });
    for (const target of [f.actor.id, deleted.id]) {
      const result = await outcome(
        services().management.setAdmin(f.target.id, f.group.id, target, true, 'req_unauthorized'),
      );
      assert.equal(result.ok, false);
      assert.equal(result.error.code, 'FORBIDDEN');
    }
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
      assert.match(name, /^easyhe-p0-06-[0-9a-f-]+$/);
      assert.equal(
        docker('inspect', name, '--format', '{{index .Config.Labels "easyhe-test"}}'),
        'p0-06',
      );
      docker('rm', '--force', '--volumes', name);
      console.log('CLEANUP isolated container and anonymous volume removed');
    }
    unlinkSync(emptyEnv);
    rmdirSync(taskDir);
    console.log(`${baseline ? 'BASELINE' : 'CURRENT'} passed=${passed} failed=${failures}`);
    process.exitCode = failures ? 1 : 0;
  });
