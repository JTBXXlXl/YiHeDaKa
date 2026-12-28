/**
 * 个人读书打卡本机 HTTP 联调（写入库内测试数据）。
 * 对齐 docs/archive/records/reading-checkin-flow-design.md、backend/docs/archive/retired/book-contract.md 个人阅读补充、
 * 以及 WebM（开发者工具）/M4A（真机常见）上传验收口径。
 *
 * 用法：
 *   # 前置：backend 已启动，Postgres 健康，COS_MODE=local
 *   node scripts/reading-checkin-integration.cjs
 *
 * 或：npm run integrate:reading-checkin
 */
const { randomUUID } = require('node:crypto');
const {
  api,
  assert,
  login,
  uid,
  idem,
  createReporter,
  ensureHealth,
  okEnvelope,
  BASE,
} = require('./lib/m2-integration-common.cjs');

const ORIGIN = BASE.replace(/\/api\/v1$/, '');

function makeTestM4a(durationMs) {
  const ftyp = Buffer.alloc(16);
  ftyp.writeUInt32BE(16, 0);
  ftyp.write('ftyp', 4, 'ascii');
  ftyp.write('isom', 8, 'ascii');
  const mvhd = Buffer.alloc(28);
  mvhd.writeUInt32BE(28, 0);
  mvhd.write('mvhd', 4, 'ascii');
  mvhd.writeUInt32BE(1000, 20);
  mvhd.writeUInt32BE(durationMs, 24);
  const moov = Buffer.alloc(8);
  moov.writeUInt32BE(8 + mvhd.length, 0);
  moov.write('moov', 4, 'ascii');
  return Buffer.concat([ftyp, moov, mvhd]);
}

/** 最小 EBML/WebM 头 + 微信路径时长线索（完整探测依赖 originalName.durationTime）。 */
function makeTestWebmStub() {
  return Buffer.from([
    0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01, 0x42, 0xf2, 0x81,
    0x04, 0x42, 0xf3, 0x81, 0x08, 0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d, 0x42, 0x87, 0x81, 0x02,
    0x42, 0x85, 0x81, 0x02,
  ]);
}

async function createPersonalBook(token, title) {
  const created = await api('/books', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': idem('rd-book') },
    body: {
      title,
      author: '联调作者',
      contentText: '个人读书打卡联调正文。\n第二段用于确认 read 接口可读。',
    },
  });
  assert(okEnvelope(created.json), `create book: ${JSON.stringify(created.json)}`);
  assert(created.json.data?.id, 'book id missing');
  return created.json.data;
}

async function personalContext(token, bookId) {
  const res = await api(`/books/${encodeURIComponent(bookId)}/personal-reading/context`, {
    method: 'POST',
    token,
  });
  assert(okEnvelope(res.json), `personal context: ${JSON.stringify(res.json)}`);
  const data = res.json.data;
  assert(data.activityId, 'activityId missing');
  assert(data.minDurationMs === 3000, `minDurationMs=${data.minDurationMs}`);
  assert(data.maxDurationMs === 600000, `maxDurationMs=${data.maxDurationMs}`);
  return data;
}

async function uploadAudio(token, activityId, input) {
  const { bytes, originalName, mimeType } = input;
  const batchId = randomUUID();
  const sessionRes = await api('/uploads/sessions', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': idem('rd-up') },
    body: {
      activityId,
      batchId,
      category: 'AUDIO',
      originalName,
      mimeType,
      sizeBytes: bytes.length,
    },
  });
  return { sessionRes, batchId, bytes, mimeType };
}

async function putAndComplete(token, session, bytes, mimeType) {
  assert(session.grant?.mode === 'local', `expected local grant, received mode=${session.grant?.mode || 'missing'}`);
  const put = await fetch(`${ORIGIN}${session.grant.uploadUrl}`, {
    method: 'PUT',
    headers: {
      'content-type': mimeType,
      Authorization: `Bearer ${token}`,
    },
    body: bytes,
  });
  assert(put.ok, `PUT ${put.status} ${await put.text()}`);
  const completed = await api(`/uploads/sessions/${session.id}/complete`, {
    method: 'POST',
    token,
  });
  return completed;
}

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('reading-checkin') ? 0 : 1);
  }

  let owner;
  try {
    owner = await login(uid('rd-owner'));
    r.pass('local-login', `user=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('reading-checkin') ? 0 : 1);
  }

  const token = owner.accessToken;
  let book;
  let activityId = '';

  try {
    book = await createPersonalBook(token, `联调个人书-${Date.now().toString(16)}`);
    r.pass('seed-personal-book', `bookId=${book.id}`);
  } catch (error) {
    r.fail('seed-personal-book', error.message);
  }

  try {
    assert(book?.id, 'no book');
    const first = await personalContext(token, book.id);
    activityId = first.activityId;
    const second = await personalContext(token, book.id);
    assert(second.activityId === first.activityId, 'context should be idempotent per user');
    r.pass('personal-reading-context', `activityId=${activityId}`);
  } catch (error) {
    r.fail('personal-reading-context', error.message);
  }

  try {
    assert(activityId, 'no activityId');
    const listed = await api('/activities?page=1&pageSize=50&status=PUBLISHED', { token });
    assert(okEnvelope(listed.json), `activities: ${JSON.stringify(listed.json)}`);
    const items = listed.json.data?.items || [];
    assert(
      !items.some((item) => item.id === activityId),
      'personal reading activity must stay hidden from activity list',
    );
    r.pass('personal-activity-hidden', `listed=${items.length}`);
  } catch (error) {
    r.fail('personal-activity-hidden', error.message);
  }

  let m4aFileId = '';
  let m4aBatchId = '';
  try {
    assert(activityId, 'no activityId');
    const bytes = makeTestM4a(5000);
    const { sessionRes, batchId } = await uploadAudio(token, activityId, {
      bytes,
      originalName: 'voice.m4a',
      mimeType: 'audio/mp4',
    });
    assert(okEnvelope(sessionRes.json), `m4a session: ${JSON.stringify(sessionRes.json)}`);
    const completed = await putAndComplete(token, sessionRes.json.data, bytes, 'audio/mp4');
    assert(okEnvelope(completed.json), `m4a complete: ${JSON.stringify(completed.json)}`);
    m4aFileId = completed.json.data.fileId;
    m4aBatchId = batchId;
    assert(m4aFileId, 'm4a fileId missing');
    r.pass('upload-m4a-complete', `fileId=${m4aFileId}`);
  } catch (error) {
    r.fail('upload-m4a-complete', error.message);
  }

  try {
    assert(activityId, 'no activityId');
    const bytes = makeTestWebmStub();
    // pad to >7 bytes already; duration from WeChat-style originalName
    const { sessionRes, batchId } = await uploadAudio(token, activityId, {
      bytes,
      originalName: `sim.durationTime=5500.webm`,
      mimeType: 'audio/webm',
    });
    assert(okEnvelope(sessionRes.json), `webm session: ${JSON.stringify(sessionRes.json)}`);
    const completed = await putAndComplete(token, sessionRes.json.data, bytes, 'audio/webm');
    assert(okEnvelope(completed.json), `webm complete: ${JSON.stringify(completed.json)}`);
    assert(completed.json.data.fileId, 'webm fileId missing');
    r.pass('upload-webm-complete', `fileId=${completed.json.data.fileId} batch=${batchId}`);
  } catch (error) {
    r.fail('upload-webm-complete', error.message);
  }

  try {
    assert(activityId, 'no activityId');
    const bytes = makeTestWebmStub();
    const { sessionRes } = await uploadAudio(token, activityId, {
      bytes,
      originalName: 'wrong.aac',
      mimeType: 'audio/aac',
    });
    // 会话可能创建成功；complete 必须因文件头不符失败
    if (!okEnvelope(sessionRes.json)) {
      r.pass('reject-webm-as-aac', `rejected at session: ${sessionRes.json?.message || sessionRes.status}`);
    } else {
      const completed = await putAndComplete(token, sessionRes.json.data, bytes, 'audio/aac');
      assert(!okEnvelope(completed.json), 'expected complete CONFLICT for webm labeled as aac');
      assert(
        completed.status === 409 || /类型|不符|容器|MIME/i.test(JSON.stringify(completed.json)),
        `unexpected reject payload: ${JSON.stringify(completed.json)}`,
      );
      r.pass('reject-webm-as-aac', `status=${completed.status} code=${completed.json?.code}`);
    }
  } catch (error) {
    r.fail('reject-webm-as-aac', error.message);
  }

  let checkinId = '';
  try {
    assert(book?.id && activityId && m4aFileId && m4aBatchId, 'missing audio checkin deps');
    const key = idem('rd-ck-audio');
    const created = await api('/checkins', {
      method: 'POST',
      token,
      headers: { 'Idempotency-Key': key },
      body: {
        activityId,
        bookId: book.id,
        text: '联调：有录音的个人读书打卡',
        fileIds: [m4aFileId],
        batchId: m4aBatchId,
      },
    });
    assert(okEnvelope(created.json), `checkin audio: ${JSON.stringify(created.json)}`);
    checkinId = created.json.data.id;
    assert(checkinId, 'checkin id missing');

    const again = await api('/checkins', {
      method: 'POST',
      token,
      headers: { 'Idempotency-Key': key },
      body: {
        activityId,
        bookId: book.id,
        text: '联调：有录音的个人读书打卡',
        fileIds: [m4aFileId],
        batchId: m4aBatchId,
      },
    });
    assert(okEnvelope(again.json), `idempotent checkin: ${JSON.stringify(again.json)}`);
    assert(again.json.data.id === checkinId, 'idempotent checkin should reuse id');
    r.pass('personal-checkin-with-audio', `checkinId=${checkinId}`);
  } catch (error) {
    r.fail('personal-checkin-with-audio', error.message);
  }

  try {
    assert(checkinId, 'no checkinId');
    const detail = await api(`/checkins/${encodeURIComponent(checkinId)}`, { token });
    assert(okEnvelope(detail.json), `detail: ${JSON.stringify(detail.json)}`);
    const data = detail.json.data;
    assert(data.personalReading === true, `personalReading=${data.personalReading}`);
    assert(
      /个人读书|个人阅读/.test(String(data.activityTitle || '')),
      `activityTitle=${data.activityTitle}`,
    );
    r.pass('checkin-detail-personal-flag', `title=${data.activityTitle}`);
  } catch (error) {
    r.fail('checkin-detail-personal-flag', error.message);
  }

  try {
    assert(book?.id && activityId, 'missing text checkin deps');
    const created = await api('/checkins', {
      method: 'POST',
      token,
      headers: { 'Idempotency-Key': idem('rd-ck-text') },
      body: {
        activityId,
        bookId: book.id,
        text: '联调：仅感想、无录音的个人读书打卡',
      },
    });
    assert(okEnvelope(created.json), `text checkin: ${JSON.stringify(created.json)}`);
    r.pass('personal-checkin-text-only', `checkinId=${created.json.data.id}`);
  } catch (error) {
    r.fail('personal-checkin-text-only', error.message);
  }

  try {
    assert(book?.id && activityId, 'missing empty checkin deps');
    const created = await api('/checkins', {
      method: 'POST',
      token,
      headers: { 'Idempotency-Key': idem('rd-ck-empty') },
      body: {
        activityId,
        bookId: book.id,
      },
    });
    assert(!okEnvelope(created.json), 'empty personal checkin should fail');
    r.pass(
      'reject-empty-personal-checkin',
      `status=${created.status} code=${created.json?.code || created.json?.errorCode}`,
    );
  } catch (error) {
    r.fail('reject-empty-personal-checkin', error.message);
  }

  try {
    assert(book?.id, 'no book');
    const mine = await api('/books?page=1&pageSize=20&sort=RECENT_READ', { token });
    assert(okEnvelope(mine.json), `mine: ${JSON.stringify(mine.json)}`);
    const row = (mine.json.data?.items || []).find((item) => item.id === book.id);
    assert(row, 'seeded book missing from RECENT_READ list');
    assert(row.lastReadAt, `lastReadAt should be set after checkin, got ${row.lastReadAt}`);
    r.pass('recent-read-after-checkin', `lastReadAt=${row.lastReadAt}`);
  } catch (error) {
    r.fail('recent-read-after-checkin', error.message);
  }

  try {
    const discover = await api('/books/discover/public?page=1&pageSize=4', { token });
    assert(okEnvelope(discover.json), `discover: ${JSON.stringify(discover.json)}`);
    assert(Array.isArray(discover.json.data?.items), 'discover items should be array');
    r.pass(
      'discover-public-recommend',
      `total=${discover.json.data.total} pageSize=${discover.json.data.pageSize}`,
    );
  } catch (error) {
    r.fail('discover-public-recommend', error.message);
  }

  process.exit(r.print('reading-checkin') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
