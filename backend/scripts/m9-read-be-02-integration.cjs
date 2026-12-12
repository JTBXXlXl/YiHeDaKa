const withCheckinTitle = require('./_inject-checkin-title.cjs');
/**
 * M9-READ-BE-02 lastReadAt 生命周期本机 HTTP 联调。
 * 对齐 book-contract.md、m9-read-pm-01：只从本人 VALID 未删除 Checkin 派生；
 * 打开正文不写统计；作废/删除后回落。
 * 用法：node scripts/m9-read-be-02-integration.cjs
 * 前置：API 已启动，Postgres/Redis 健康，local: 登录可用。
 */
require('dotenv').config();
const { PrismaClient } = require('@prisma/client');

const BASE = process.env.EASYHE_API || 'http://127.0.0.1:3000/api/v1';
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

function idem(prefix) {
  return `${prefix}-${Date.now().toString(16)}abcdef12`;
}

function uid(prefix) {
  return `${prefix}-${Date.now().toString(16)}${Math.random().toString(16).slice(2, 6)}`;
}

function isoIn(hoursFromNow) {
  return new Date(Date.now() + hoursFromNow * 3600 * 1000).toISOString();
}

function checkinRules() {
  return {
    frequencyType: 'DAILY',
    dailySubmissionLimit: 10,
    allowViewOthers: false,
    contentRule: {
      text: { enabled: true, required: true, maxLength: 5000 },
      image: { enabled: false, required: false, maxCount: 9 },
      file: { enabled: false, required: false, maxCount: 5 },
      minimumContentTypes: 1,
    },
  };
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

async function createPublishedActivity(token, title, groupId) {
  const created = await api('/activities', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': idem('m9readbe02-act') },
    body: {
      type: 'CHECKIN',
      title,
      groupId: groupId || undefined,
      timezone: 'Asia/Shanghai',
      startAt: isoIn(-1),
      rules: checkinRules(),
    },
  });
  assert(ok(created.json), `create activity: ${JSON.stringify(created.json)}`);
  const activityId = created.json.data.id;
  const published = await api(`/activities/${activityId}/publish`, {
    method: 'POST',
    token,
    body: {},
  });
  assert(ok(published.json), `publish: ${JSON.stringify(published.json)}`);
  return activityId;
}

async function submitText(token, activityId, bookId, text) {
  const res = await api('/checkins', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': idem('m9readbe02-ck') },
    body: { activityId, bookId, text },
  });
  assert(ok(res.json), `checkin: ${JSON.stringify(res.json)}`);
  return res.json.data;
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
    process.exit(r.print('M9-READ-BE-02') ? 0 : 1);
  }

  let owner;
  let other;
  try {
    owner = await login(uid('m9readbe02-owner'));
    other = await login(uid('m9readbe02-other'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M9-READ-BE-02') ? 0 : 1);
  }

  let bookId = '';
  let otherBookId = '';
  let activityId = '';
  let otherActivityId = '';
  let firstId = '';
  let secondId = '';

  try {
    const book = await api('/books', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9readbe02-book') },
      body: { title: 'READ-BE-02 生命周期书', contentText: '只读不统计。' },
    });
    assert(ok(book.json), `book: ${JSON.stringify(book.json)}`);
    bookId = book.json.data.id;

    const otherBook = await api('/books', {
      method: 'POST',
      token: other.accessToken,
      headers: { 'Idempotency-Key': idem('m9readbe02-obook') },
      body: { title: '他人书不影响', contentText: '他人正文' },
    });
    assert(ok(otherBook.json), `other book: ${JSON.stringify(otherBook.json)}`);
    otherBookId = otherBook.json.data.id;

    activityId = await createPublishedActivity(owner.accessToken, 'READ-BE-02个人打卡');
    otherActivityId = await createPublishedActivity(other.accessToken, 'READ-BE-02他人打卡');
    r.pass('seed-book-activity', `book=${bookId}`);
  } catch (error) {
    r.fail('seed-book-activity', error.message);
    await db.$disconnect().catch(() => {});
    process.exit(r.print('M9-READ-BE-02') ? 0 : 1);
  }

  try {
    const beforeEvents = await db.outboxEvent.count();
    const beforeFacts = await db.userActivityDailyStat.count({
      where: { activityId, userId: owner.user.id },
    });

    const read1 = await api(`/books/${bookId}/read`, { token: owner.accessToken });
    assert(ok(read1.json), `read1: ${JSON.stringify(read1.json)}`);
    assert(read1.json.data.lastReadAt == null, `lastReadAt should be null: ${read1.json.data.lastReadAt}`);

    const read2 = await api(`/books/${bookId}/read`, { token: owner.accessToken });
    assert(ok(read2.json), `read2: ${JSON.stringify(read2.json)}`);
    assert(read2.json.data.lastReadAt == null, 'second open still null');

    const afterEvents = await db.outboxEvent.count();
    const afterFacts = await db.userActivityDailyStat.count({
      where: { activityId, userId: owner.user.id },
    });
    assert(afterEvents === beforeEvents, `open must not write outbox: ${beforeEvents}→${afterEvents}`);
    assert(afterFacts === beforeFacts, `open must not write daily facts: ${beforeFacts}→${afterFacts}`);
    r.pass('open-read-no-stats', 'outbox/daily unchanged; lastReadAt null');
  } catch (error) {
    r.fail('open-read-no-stats', error.message);
  }

  try {
    const first = await submitText(owner.accessToken, activityId, bookId, '第一次有效阅读打卡');
    firstId = first.id;
    await sleep(50);
    const second = await submitText(owner.accessToken, activityId, bookId, '第二次有效阅读打卡');
    secondId = second.id;

    const after = await api(`/books/${bookId}/read`, { token: owner.accessToken });
    assert(ok(after.json), `after submit: ${JSON.stringify(after.json)}`);
    assert(after.json.data.lastReadAt, 'lastReadAt should update after VALID checkin');
    const afterTs = new Date(after.json.data.lastReadAt).getTime();

    const mine = await api(
      `/books?page=1&pageSize=20&title=${encodeURIComponent('READ-BE-02 生命周期书')}`,
      { token: owner.accessToken },
    );
    assert(ok(mine.json), `mine: ${JSON.stringify(mine.json)}`);
    const mineRow = (mine.json.data.items || []).find((row) => row.id === bookId);
    assert(mineRow, 'book in mine list');
    assert(
      new Date(mineRow.lastReadAt).getTime() === afterTs,
      `mine lastReadAt mismatch ${mineRow.lastReadAt} vs ${after.json.data.lastReadAt}`,
    );

    const recent = await api(
      `/books?page=1&pageSize=20&sort=RECENT_READ&title=${encodeURIComponent('READ-BE-02 生命周期书')}`,
      { token: owner.accessToken },
    );
    assert(ok(recent.json), `recent: ${JSON.stringify(recent.json)}`);
    const recentRow = (recent.json.data.items || []).find((row) => row.id === bookId);
    assert(recentRow, 'book in RECENT_READ');
    assert(
      new Date(recentRow.lastReadAt).getTime() === afterTs,
      `RECENT_READ lastReadAt mismatch`,
    );
    r.pass('valid-checkin-sets-lastReadAt', after.json.data.lastReadAt);
  } catch (error) {
    r.fail('valid-checkin-sets-lastReadAt', error.message);
  }

  try {
    const before = await api(`/books/${bookId}/read`, { token: owner.accessToken });
    assert(ok(before.json), `before other: ${JSON.stringify(before.json)}`);
    const beforeTs = before.json.data.lastReadAt;

    await submitText(other.accessToken, otherActivityId, otherBookId, '他人打卡不应影响');

    const after = await api(`/books/${bookId}/read`, { token: owner.accessToken });
    assert(ok(after.json), `after other: ${JSON.stringify(after.json)}`);
    assert(
      after.json.data.lastReadAt === beforeTs,
      `other user must not change owner lastReadAt: ${beforeTs} → ${after.json.data.lastReadAt}`,
    );
    r.pass('other-user-isolated', 'owner lastReadAt unchanged');
  } catch (error) {
    r.fail('other-user-isolated', error.message);
  }

  try {
    assert(firstId && secondId, 'need two submission ids');
    const beforeVoid = await api(`/books/${bookId}/read`, { token: owner.accessToken });
    assert(ok(beforeVoid.json) && beforeVoid.json.data.lastReadAt, 'need lastReadAt before void');
    const peak = beforeVoid.json.data.lastReadAt;

    const voided = await api(`/checkins/${secondId}/void`, {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9readbe02-void') },
      body: { reason: 'READ-BE-02 作废最新回落' },
    });
    assert(ok(voided.json), `void: ${JSON.stringify(voided.json)}`);

    const afterVoid = await api(`/books/${bookId}/read`, { token: owner.accessToken });
    assert(ok(afterVoid.json), `after void: ${JSON.stringify(afterVoid.json)}`);
    assert(afterVoid.json.data.lastReadAt, 'should fall back to first VALID');
    assert(
      new Date(afterVoid.json.data.lastReadAt).getTime() < new Date(peak).getTime() ||
        afterVoid.json.data.lastReadAt !== peak,
      `expected fallback from ${peak} got ${afterVoid.json.data.lastReadAt}`,
    );

    const firstDetail = await api(`/checkins/${firstId}`, { token: owner.accessToken });
    assert(ok(firstDetail.json), `first detail: ${JSON.stringify(firstDetail.json)}`);
    const firstSubmitted =
      firstDetail.json.data.submittedAt || firstDetail.json.data.version?.createdAt;
    if (firstSubmitted) {
      assert(
        new Date(afterVoid.json.data.lastReadAt).getTime() === new Date(firstSubmitted).getTime(),
        `fallback should equal first submittedAt ${firstSubmitted}`,
      );
    }
    r.pass('void-falls-back', `${peak} → ${afterVoid.json.data.lastReadAt}`);
  } catch (error) {
    r.fail('void-falls-back', error.message);
  }

  try {
    assert(firstId, 'firstId required');
    const removed = await api(`/checkins/${firstId}`, {
      method: 'DELETE',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9readbe02-del') },
      body: {},
    });
    assert(ok(removed.json) || removed.status === 200, `delete: ${JSON.stringify(removed.json)}`);

    const afterDelete = await api(`/books/${bookId}/read`, { token: owner.accessToken });
    assert(ok(afterDelete.json), `after delete: ${JSON.stringify(afterDelete.json)}`);
    assert(
      afterDelete.json.data.lastReadAt == null,
      `lastReadAt should be null after delete: ${afterDelete.json.data.lastReadAt}`,
    );

    const mine = await api(
      `/books?page=1&pageSize=20&title=${encodeURIComponent('READ-BE-02 生命周期书')}`,
      { token: owner.accessToken },
    );
    assert(ok(mine.json), `mine after delete: ${JSON.stringify(mine.json)}`);
    const mineRow = (mine.json.data.items || []).find((row) => row.id === bookId);
    assert(mineRow && mineRow.lastReadAt == null, 'mine lastReadAt null');

    const recent = await api(
      `/books?page=1&pageSize=20&sort=RECENT_READ&title=${encodeURIComponent('READ-BE-02 生命周期书')}`,
      { token: owner.accessToken },
    );
    assert(ok(recent.json), `recent after delete: ${JSON.stringify(recent.json)}`);
    const recentRow = (recent.json.data.items || []).find((row) => row.id === bookId);
    assert(recentRow && recentRow.lastReadAt == null, 'RECENT_READ lastReadAt null');
    r.pass('delete-falls-to-null', 'read/mine/RECENT_READ all null');
  } catch (error) {
    r.fail('delete-falls-to-null', error.message);
  } finally {
    await db.$disconnect().catch(() => {});
  }

  process.exit(r.print('M9-READ-BE-02') ? 0 : 1);
}

main().catch(async (error) => {
  console.error(error);
  await db.$disconnect().catch(() => {});
  process.exit(1);
});
