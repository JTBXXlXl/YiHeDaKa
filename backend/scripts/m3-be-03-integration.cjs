/**
 * M3-BE-03 本机 HTTP + Worker 联调（上传→合规删除→Worker 物理删除）。
 * 用法：node scripts/m3-be-03-integration.cjs
 * 前置：API(+Worker) 已启动，Postgres/Redis 健康，local 存储与 local: 登录可用。
 * 环境：EASYHE_API（默认 http://127.0.0.1:3000/api/v1）；合规走 /staff/files/:id/compliance-delete
 */
require('dotenv').config();
const { randomUUID } = require('node:crypto');
const { PrismaClient, FileStatus } = require('@prisma/client');

const BASE = process.env.EASYHE_API || 'http://127.0.0.1:3000/api/v1';
const db = new PrismaClient();

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function api(base, path, { method = 'GET', token, body, headers = {}, raw } = {}) {
  let lastError;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const response = await fetch(`${base}${path}`, {
        method,
        headers: {
          ...(raw ? {} : { 'content-type': 'application/json' }),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...headers,
        },
        body: raw ? body : body === undefined ? undefined : JSON.stringify(body),
      });
      const json = raw
        ? await response.json().catch(() => ({}))
        : await response.json().catch(() => ({}));
      return { status: response.status, json };
    } catch (error) {
      lastError = error;
      await sleep(400 * (attempt + 1));
    }
  }
  throw lastError;
}

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function ok(json) {
  return json.code === 0 || json.code === '0' || json.code === 'OK';
}

function idem(prefix) {
  return `${prefix}-${Date.now().toString(16)}abcdef12`;
}

function uid(prefix) {
  return `${prefix}-${Date.now().toString(16)}${Math.random().toString(16).slice(2, 6)}`;
}


function print(results) {
  for (const row of results) {
    const tag = row.ok ? 'PASS' : row.soft ? 'SOFT' : 'FAIL';
    console.log(`${tag}  ${row.name}  ${row.detail || ''}`);
  }
  const hard = results.filter((r) => !r.ok && !r.soft).length;
  const soft = results.filter((r) => r.soft).length;
  console.log(
    `\n${results.length - hard - soft}/${results.length} passed` +
      (soft ? ` (${soft} soft/deferred)` : ''),
  );
  return hard === 0;
}

async function login(localId) {
  const nonce = `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`;
  const { status, json } = await api(BASE, '/auth/wechat-login', {
    method: 'POST',
    body: { code: `local:${localId}.${nonce}` },
  });
  assert(status === 200 || status === 201, `login ${localId}: ${status} ${JSON.stringify(json)}`);
  assert(ok(json), `login envelope ${JSON.stringify(json)}`);
  return json.data;
}

async function main() {
  const results = [];
  const pass = (name, detail) => results.push({ name, ok: true, detail });
  const fail = (name, detail) => results.push({ name, ok: false, soft: false, detail });
  const soft = (name, detail) => results.push({ name, ok: false, soft: true, detail });

  let owner;
  let staffToken = '';
  let activityId = '';
  let sessionId = '';
  let fileId = '';
  let jobId = '';

  try {
    const health = await fetch(`${BASE}/health/ready`);
    assert(health.ok, `health ${health.status}`);
    pass('health-ready', await health.text());
  } catch (error) {
    fail('health-ready', error.message);
    process.exit(print(results) ? 0 : 1);
  }

  try {
    owner = await login(uid('m3be03-owner'));
    await db.platformUserRole.upsert({
      where: { userId_role: { userId: owner.user.id, role: 'PLATFORM_MODERATOR' } },
      create: { userId: owner.user.id, role: 'PLATFORM_MODERATOR' },
      update: {},
    });
    pass('local-login-staff', `owner=${owner.user.id} PLATFORM_MODERATOR`);
  } catch (error) {
    fail('local-login-staff', error.message);
  }

  try {
    assert(owner, 'owner missing');
    const startAt = new Date(Date.now() - 86400000).toISOString();
    const act = await api(BASE, '/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m3be03-act') },
      body: {
        type: 'CHECKIN',
        title: 'M3BE03清理联调',
        joinPolicy: 'DIRECT',
        startAt,
        rules: {
          frequencyType: 'DAILY',
          dailySubmissionLimit: 3,
          contentRule: {
            text: { enabled: true, required: false, maxLength: 500 },
            image: { enabled: true, required: false, maxCount: 1 },
            file: { enabled: false },
            minimumContentTypes: 1,
          },
          allowViewOthers: false,
        },
      },
    });
    assert(act.status === 201, `activity ${act.status} ${JSON.stringify(act.json)}`);
    activityId = act.json.data.id;
    const publish = await api(BASE, `/activities/${activityId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
    });
    assert(publish.status === 200, `publish ${publish.status}`);
    pass('publish-activity', activityId);
  } catch (error) {
    fail('publish-activity', error.message);
  }

  const pngBytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );

  try {
    assert(owner && activityId, 'prereq missing');
    const batchId = randomUUID();
    const created = await api(BASE, '/uploads/sessions', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m3be03-up') },
      body: {
        activityId,
        batchId,
        category: 'IMAGE',
        originalName: 'm3be03.png',
        mimeType: 'image/png',
        sizeBytes: pngBytes.length,
      },
    });
    assert(created.status === 200 && ok(created.json), `session ${created.status}`);
    sessionId = created.json.data.id;
    const uploadUrl = created.json.data.grant?.uploadUrl;
    assert(uploadUrl, 'missing local uploadUrl');
    const put = await fetch(`http://127.0.0.1:3000${uploadUrl}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${owner.accessToken}`,
        'content-type': 'image/png',
      },
      body: pngBytes,
    });
    assert(put.status === 200, `local put ${put.status}`);
    const complete = await api(BASE, `/uploads/sessions/${sessionId}/complete`, {
      method: 'POST',
      token: owner.accessToken,
    });
    assert(complete.status === 200 && ok(complete.json), `complete ${complete.status}`);
    fileId = complete.json.data.fileId;
    assert(fileId, 'missing fileId');
    const file = await db.file.findUniqueOrThrow({ where: { id: fileId } });
    assert(file.status === FileStatus.UPLOADED, `expected UPLOADED got ${file.status}`);
    pass('upload-complete', `file=${fileId} session=${sessionId}`);
  } catch (error) {
    fail('upload-complete', error.message);
  }

  try {
    assert(owner, 'owner missing');
    staffToken = owner.accessToken;
    pass('staff-token', 'wechat session');
  } catch (error) {
    fail('staff-token', error.message);
  }

  try {
    assert(fileId, 'file missing');
    const unauth = await api(BASE, `/staff/files/${fileId}/compliance-delete`, {
      method: 'POST',
      body: { reason: '合规联调删除原因' },
    });
    assert(unauth.status === 401 || unauth.status === 403, `expected 401/403 got ${unauth.status}`);
    pass('compliance-requires-auth', String(unauth.status));
  } catch (error) {
    fail('compliance-requires-auth', error.message);
  }

  try {
    assert(staffToken && fileId, 'prereq missing');
    const bad = await api(BASE, `/staff/files/${fileId}/compliance-delete`, {
      method: 'POST',
      token: staffToken,
      body: { reason: '短' },
    });
    assert(bad.status === 400, `expected 400 got ${bad.status}`);
    const missing = await api(BASE, `/staff/files/${randomUUID()}/compliance-delete`, {
      method: 'POST',
      token: staffToken,
      body: { reason: '合规联调删除原因' },
    });
    assert(missing.status === 404, `expected 404 got ${missing.status}`);
    pass('compliance-validate-and-404', `400+404`);
  } catch (error) {
    fail('compliance-validate-and-404', error.message);
  }

  try {
    assert(staffToken && fileId, 'prereq missing');
    const first = await api(BASE, `/staff/files/${fileId}/compliance-delete`, {
      method: 'POST',
      token: staffToken,
      body: { reason: '合规联调删除原因-M3BE03' },
    });
    assert(first.status === 200 && ok(first.json), `first ${first.status} ${JSON.stringify(first.json)}`);
    jobId = first.json.data.id;
    assert(first.json.data.status === 'PENDING' || first.json.data.status === 'RUNNING', first.json.data.status);
    const file = await db.file.findUniqueOrThrow({ where: { id: fileId } });
    assert(file.status === FileStatus.DELETING, `expected DELETING got ${file.status}`);
    const second = await api(BASE, `/staff/files/${fileId}/compliance-delete`, {
      method: 'POST',
      token: staffToken,
      body: { reason: '合规联调删除原因-重复' },
    });
    assert(second.status === 200 && ok(second.json), `second ${second.status}`);
    assert(second.json.data.id === jobId, 'duplicate should return same job');
    const jobCount = await db.fileDeletionJob.count({ where: { uploadSessionId: sessionId } });
    assert(jobCount === 1, `expected 1 job got ${jobCount}`);
    pass('compliance-delete-idempotent', `job=${jobId}`);
  } catch (error) {
    fail('compliance-delete-idempotent', error.message);
  }

  try {
    assert(fileId && jobId, 'prereq missing');
    let deleted = false;
    let lastStatus = '';
    for (let i = 0; i < 90; i += 1) {
      const file = await db.file.findUniqueOrThrow({ where: { id: fileId } });
      const job = await db.fileDeletionJob.findUniqueOrThrow({ where: { id: jobId } });
      lastStatus = `${file.status}/${job.status}`;
      if (
        file.status === FileStatus.DELETED &&
        (job.status === 'COMPLETED' || job.status === 'SUCCEEDED')
      ) {
        assert(file.deletedAt, 'deletedAt missing');
        assert(file.objectKey, 'metadata objectKey should remain');
        deleted = true;
        break;
      }
      if (job.status === 'DEAD_LETTER') throw new Error(`job dead-letter: ${job.lastErrorCode}`);
      await sleep(2000);
    }
    assert(deleted, `worker did not finish within 180s last=${lastStatus}`);
    pass('worker-physical-delete', lastStatus);
  } catch (error) {
    fail('worker-physical-delete', error.message);
  }

  try {
    assert(fileId, 'file missing');
    const audits = await db.auditLog.count({
      where: { targetId: fileId, action: 'FILE_COMPLIANCE_DELETION_REQUESTED' },
    });
    assert(audits >= 1, `audit missing count=${audits}`);
    const outbox = await db.outboxEvent.count({
      where: { aggregateId: jobId, eventType: { in: ['File.DeletionRequested', 'File.Deleted'] } },
    });
    assert(outbox >= 1, `outbox missing count=${outbox}`);
    pass('audit-and-outbox', `audit=${audits} outbox>=${outbox}`);
  } catch (error) {
    fail('audit-and-outbox', error.message);
  }

  soft(
    'real-cos-delete',
    '真实 COS DeleteObject / 短链强制失效仍延期；本轮仅 local 存储 + Worker',
  );

  try {
    if (owner?.user?.id) {
      await db.platformUserRole.deleteMany({
        where: { userId: owner.user.id, role: 'PLATFORM_MODERATOR' },
      });
    }
  } catch {
    /* ignore */
  }
  await db.$disconnect();
  process.exit(print(results) ? 0 : 1);
}

main().catch(async (error) => {
  console.error(error);
  await db.$disconnect().catch(() => undefined);
  process.exit(1);
});
