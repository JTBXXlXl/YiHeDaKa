const withCheckinTitle = require('./_inject-checkin-title.cjs');
/**
 * M9-READ-BE-01 正文阅读鉴权本机 HTTP 联调。
 * 对齐 book-contract.md、m9-read-pm-01：GET /books/:id/read、POST /books/:id/content/access。
 * 用法：node scripts/m9-read-be-01-integration.cjs
 * 前置：API 已启动，Postgres/Redis 健康，COS_MODE=local，local: 登录可用。
 */
require('dotenv').config();
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');

const BASE = process.env.EASYHE_API || 'http://127.0.0.1:3000/api/v1';
const ORIGIN = BASE.replace(/\/api\/v1\/?$/, '');
const db = new PrismaClient();

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function api(pathname, { method = 'GET', token, body, headers = {} } = {}) {
  let lastError;
  const payload = withCheckinTitle(pathname, method, body);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const response = await fetch(`${BASE}${pathname}`, {
        method,
        headers: {
          'content-type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...headers,
        },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      });
      const json = await response.json().catch(() => ({}));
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

function notFound(res) {
  return res.status === 404 && res.json.code === 'RESOURCE_NOT_FOUND';
}

function idem(prefix) {
  return `${prefix}-${Date.now().toString(16)}abcdef12`;
}

function uid(prefix) {
  return `${prefix}-${Date.now().toString(16)}${Math.random().toString(16).slice(2, 6)}`;
}

async function login(localId) {
  const nonce = `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`;
  const { status, json } = await api('/auth/wechat-login', {
    method: 'POST',
    body: { code: `local:${localId}.${nonce}` },
  });
  assert(status === 200 || status === 201, `login ${localId}: ${status} ${JSON.stringify(json)}`);
  assert(ok(json), `login envelope ${JSON.stringify(json)}`);
  return json.data;
}

function createReporter() {
  const results = [];
  return {
    pass(name, detail) {
      results.push({ name, ok: true, detail });
    },
    fail(name, detail) {
      results.push({ name, ok: false, detail });
    },
    print(label) {
      const passed = results.filter((r) => r.ok).length;
      const failed = results.filter((r) => !r.ok).length;
      console.log(`\n=== ${label} ${passed}/${results.length} passed, ${failed} failed ===`);
      for (const row of results) {
        console.log(`${row.ok ? 'PASS' : 'FAIL'} ${row.name}${row.detail ? ` — ${row.detail}` : ''}`);
      }
      return failed === 0;
    },
  };
}

async function uploadDocument(token, text) {
  const bytes = Buffer.from(text, 'utf8');
  const batchId = randomUUID();
  const sessionRes = await api('/uploads/sessions', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': idem('m9readbe01-up') },
    body: {
      batchId,
      category: 'DOCUMENT',
      originalName: 'chapter.txt',
      mimeType: 'text/plain',
      sizeBytes: bytes.length,
    },
  });
  assert(ok(sessionRes.json), `session: ${JSON.stringify(sessionRes.json)}`);
  const session = sessionRes.json.data;
  assert(session.grant?.mode === 'local' && session.grant.uploadUrl, 'local grant required');
  const put = await fetch(`${ORIGIN}${session.grant.uploadUrl}`, {
    method: 'PUT',
    headers: { 'content-type': 'text/plain', Authorization: `Bearer ${token}` },
    body: bytes,
  });
  assert(put.ok, `PUT ${put.status} ${await put.text()}`);
  const completed = await api(`/uploads/sessions/${session.id}/complete`, {
    method: 'POST',
    token,
  });
  assert(ok(completed.json), `complete: ${JSON.stringify(completed.json)}`);
  const fileId = completed.json.data.fileId;
  assert(fileId, 'missing fileId');
  return { fileId, bytes };
}

async function main() {
  const r = createReporter();

  try {
    const health = await api('/health/ready');
    assert(ok(health.json), `health: ${JSON.stringify(health.json)}`);
    assert(health.json.data?.dependencies?.postgres === 'up', 'postgres down');
    assert(health.json.data?.dependencies?.redis === 'up', 'redis down');
    r.pass('health', 'postgres/redis up');
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M9-READ-BE-01') ? 0 : 1);
  }

  let owner;
  let member;
  let outsider;
  try {
    owner = await login(uid('m9readbe01-owner'));
    member = await login(uid('m9readbe01-member'));
    outsider = await login(uid('m9readbe01-out'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M9-READ-BE-01') ? 0 : 1);
  }

  let textBookId = '';
  let fileBookId = '';
  let groupId = '';

  try {
    const book = await api('/books', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9readbe01-text') },
      body: { title: 'READ-BE-01 文本书', contentText: '第一章 鉴权正文。' },
    });
    assert(ok(book.json), `create text book: ${JSON.stringify(book.json)}`);
    textBookId = book.json.data.id;

    const opened = await api(`/books/${textBookId}/read`, { token: owner.accessToken });
    assert(ok(opened.json), `owner read: ${JSON.stringify(opened.json)}`);
    assert(opened.json.data.contentText === '第一章 鉴权正文。', 'contentText mismatch');
    assert(opened.json.data.contentFile == null, 'text book should not have contentFile');
    assert(
      opened.json.data.lastReadAt == null,
      `open must not set lastReadAt: ${opened.json.data.lastReadAt}`,
    );

    const noFile = await api(`/books/${textBookId}/content/access`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    assert(notFound(noFile), `text-only access: ${JSON.stringify(noFile.json)}`);
    r.pass('owner-read-text', textBookId);
  } catch (error) {
    r.fail('owner-read-text', error.message);
  }

  try {
    const upload = await uploadDocument(owner.accessToken, 'file-body-for-access');
    const book = await api('/books', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9readbe01-file') },
      body: { title: 'READ-BE-01 文件书', contentFileId: upload.fileId },
    });
    assert(ok(book.json), `create file book: ${JSON.stringify(book.json)}`);
    fileBookId = book.json.data.id;

    const opened = await api(`/books/${fileBookId}/read`, { token: owner.accessToken });
    assert(ok(opened.json), `file read: ${JSON.stringify(opened.json)}`);
    assert(opened.json.data.contentText == null || opened.json.data.contentText === '', 'no text');
    assert(
      opened.json.data.contentFile?.mimeType === 'text/plain' &&
        opened.json.data.contentFile?.originalName === 'chapter.txt',
      `contentFile meta: ${JSON.stringify(opened.json.data.contentFile)}`,
    );

    const issued = await api(`/books/${fileBookId}/content/access`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    assert(ok(issued.json), `access: ${JSON.stringify(issued.json)}`);
    assert(issued.json.data.url, 'missing url');
    assert(issued.json.data.mimeType === 'text/plain', 'mimeType');
    assert(issued.json.data.originalName === 'chapter.txt', 'originalName');
    const ttlMs = new Date(issued.json.data.expiresAt).getTime() - Date.now();
    assert(ttlMs > 0 && ttlMs <= 60_000, `expiresAt ttl=${ttlMs}ms not within 60s`);
    r.pass('owner-content-access-60s', `ttl≈${Math.round(ttlMs / 1000)}s`);
  } catch (error) {
    r.fail('owner-content-access-60s', error.message);
  }

  try {
    const forgedId = randomUUID();
    const forgedRead = await api(`/books/${forgedId}/read`, { token: owner.accessToken });
    assert(notFound(forgedRead), `forged read: ${JSON.stringify(forgedRead.json)}`);
    const forgedAccess = await api(`/books/${forgedId}/content/access`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    assert(notFound(forgedAccess), `forged access: ${JSON.stringify(forgedAccess.json)}`);

    if (fileBookId) {
      const outRead = await api(`/books/${fileBookId}/read`, { token: outsider.accessToken });
      assert(notFound(outRead), `outsider read private: ${JSON.stringify(outRead.json)}`);
      const outAccess = await api(`/books/${fileBookId}/content/access`, {
        method: 'POST',
        token: outsider.accessToken,
        body: {},
      });
      assert(notFound(outAccess), `outsider access private: ${JSON.stringify(outAccess.json)}`);
    }
    r.pass('authz-forged-outsider-404', 'forged + non-member → 404');
  } catch (error) {
    r.fail('authz-forged-outsider-404', error.message);
  }

  try {
    const group = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9readbe01-g') },
      body: {
        name: 'READ-BE-01共读圈',
        visibility: 'DISCOVERABLE',
        joinPolicy: 'DIRECT',
        showMemberList: true,
      },
    });
    assert(ok(group.json), `group: ${JSON.stringify(group.json)}`);
    groupId = group.json.data.id;

    const invite = await api('/invites', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9readbe01-inv') },
      body: { targetType: 'GROUP', targetId: groupId },
    });
    assert(ok(invite.json), `invite: ${JSON.stringify(invite.json)}`);
    const joined = await api('/invites/join', {
      method: 'POST',
      token: member.accessToken,
      body: { code: invite.json.data.code },
    });
    assert(ok(joined.json) || joined.status === 200, `join: ${JSON.stringify(joined.json)}`);

    assert(fileBookId, 'fileBookId required');
    const add = await api(`/groups/${groupId}/books`, {
      method: 'POST',
      token: owner.accessToken,
      body: { bookId: fileBookId },
    });
    assert(ok(add.json), `add shelf: ${JSON.stringify(add.json)}`);

    const memberRead = await api(`/books/${fileBookId}/read`, { token: member.accessToken });
    assert(ok(memberRead.json), `member read: ${JSON.stringify(memberRead.json)}`);
    assert(
      memberRead.json.data.contentFile?.mimeType === 'text/plain',
      'member sees contentFile meta',
    );
    const memberAccess = await api(`/books/${fileBookId}/content/access`, {
      method: 'POST',
      token: member.accessToken,
      body: {},
    });
    assert(ok(memberAccess.json), `member access: ${JSON.stringify(memberAccess.json)}`);
    assert(memberAccess.json.data.url, 'member url');

    const left = await api(`/groups/${groupId}/leave`, {
      method: 'POST',
      token: member.accessToken,
      body: {},
    });
    assert(ok(left.json) || left.status === 200, `leave: ${JSON.stringify(left.json)}`);

    const afterLeaveRead = await api(`/books/${fileBookId}/read`, { token: member.accessToken });
    assert(notFound(afterLeaveRead), `left member read: ${JSON.stringify(afterLeaveRead.json)}`);
    const afterLeaveAccess = await api(`/books/${fileBookId}/content/access`, {
      method: 'POST',
      token: member.accessToken,
      body: {},
    });
    assert(
      notFound(afterLeaveAccess),
      `left member access: ${JSON.stringify(afterLeaveAccess.json)}`,
    );
    r.pass('shelf-member-leave-revokes', 'ACTIVE read OK → LEFT 404');
  } catch (error) {
    r.fail('shelf-member-leave-revokes', error.message);
  }

  try {
    assert(textBookId, 'textBookId required');
    await db.book.update({
      where: { id: textBookId },
      data: { reviewStatus: 'PENDING', visibility: 'PRIVATE' },
    });
    const pending = await api(`/books/${textBookId}/read`, { token: outsider.accessToken });
    assert(notFound(pending), `pending read: ${JSON.stringify(pending.json)}`);
    const pendingAccess = await api(`/books/${textBookId}/content/access`, {
      method: 'POST',
      token: outsider.accessToken,
      body: {},
    });
    assert(notFound(pendingAccess), `pending access: ${JSON.stringify(pendingAccess.json)}`);

    await db.book.update({
      where: { id: textBookId },
      data: { visibility: 'PUBLIC', reviewStatus: 'APPROVED' },
    });
    const approved = await api(`/books/${textBookId}/read`, { token: outsider.accessToken });
    assert(ok(approved.json), `approved read: ${JSON.stringify(approved.json)}`);
    assert(approved.json.data.contentText === '第一章 鉴权正文。', 'public content');

    await db.book.update({
      where: { id: textBookId },
      data: { visibility: 'PRIVATE', reviewStatus: 'WITHDRAWN' },
    });
    const withdrawn = await api(`/books/${textBookId}/read`, { token: outsider.accessToken });
    assert(notFound(withdrawn), `withdrawn read: ${JSON.stringify(withdrawn.json)}`);
    r.pass('public-review-matrix', 'PENDING/WITHDRAWN 404；APPROVED 可读');
  } catch (error) {
    r.fail('public-review-matrix', error.message);
  } finally {
    await db.$disconnect().catch(() => {});
  }

  process.exit(r.print('M9-READ-BE-01') ? 0 : 1);
}

main().catch(async (error) => {
  console.error(error);
  await db.$disconnect().catch(() => {});
  process.exit(1);
});
