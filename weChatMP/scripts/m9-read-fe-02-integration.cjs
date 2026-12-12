/**
 * M9-READ-FE-02 边看边录（页内阅读 + 录音提交）本机 HTTP 联调。
 * 对齐 book-contract read/access、checkin-audio-book-contract、m9-read-pm-01。
 * 用法：node scripts/m9-read-fe-02-integration.cjs
 *
 * 覆盖：打开正文不改 lastReadAt；文本正文可读；零绑定个人活动带 bookId 提交更新 lastReadAt；
 * 绑书活动预填门禁；伪造书 404。PDF 同屏属 M9-READ-FE-03；真机 RecorderManager 属 QA。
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
  isoIn,
  BASE,
} = require('./lib/m2-integration-common.cjs');

const ORIGIN = BASE.replace(/\/api\/v1$/, '');

function audioRules() {
  return {
    frequencyType: 'DAILY',
    dailySubmissionLimit: 10,
    allowViewOthers: false,
    contentRule: {
      text: { enabled: false, required: false, maxLength: 5000 },
      image: { enabled: false, required: false, maxCount: 9 },
      file: { enabled: false, required: false, maxCount: 5 },
      audio: {
        enabled: true,
        required: true,
        maxCount: 1,
        minDurationMs: 3000,
        maxDurationMs: 600000,
      },
      minimumContentTypes: 1,
    },
  };
}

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

async function createPublishedActivity(token, title, groupId) {
  const created = await api('/activities', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': idem('m9readfe02-act') },
    body: {
      type: 'CHECKIN',
      title,
      groupId: groupId || undefined,
      timezone: 'Asia/Shanghai',
      startAt: isoIn(-1),
      rules: audioRules(),
    },
  });
  assert(okEnvelope(created.json), `create activity: ${JSON.stringify(created.json)}`);
  const activityId = created.json.data.id;
  const published = await api(`/activities/${activityId}/publish`, {
    method: 'POST',
    token,
    body: {},
  });
  assert(okEnvelope(published.json), `publish: ${JSON.stringify(published.json)}`);
  return activityId;
}

async function uploadAudio(token, activityId, durationMs) {
  const bytes = makeTestM4a(durationMs);
  const batchId = randomUUID();
  const sessionRes = await api('/uploads/sessions', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': idem('m9readfe02-up') },
    body: {
      activityId,
      batchId,
      category: 'AUDIO',
      originalName: 'voice.m4a',
      mimeType: 'audio/mp4',
      sizeBytes: bytes.length,
    },
  });
  assert(okEnvelope(sessionRes.json), `session: ${JSON.stringify(sessionRes.json)}`);
  const session = sessionRes.json.data;
  assert(session.grant && session.grant.mode === 'local', `expected local grant`);
  const put = await fetch(`${ORIGIN}${session.grant.uploadUrl}`, {
    method: 'PUT',
    headers: {
      'content-type': 'audio/mp4',
      Authorization: `Bearer ${token}`,
    },
    body: bytes,
  });
  assert(put.ok, `local PUT ${put.status}`);
  const completed = await api(`/uploads/sessions/${session.id}/complete`, {
    method: 'POST',
    token,
  });
  assert(okEnvelope(completed.json), `complete: ${JSON.stringify(completed.json)}`);
  return { fileId: completed.json.data.fileId, batchId };
}

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M9-READ-FE-02') ? 0 : 1);
  }

  let owner;
  try {
    owner = await login(uid('m9readfe02-owner'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M9-READ-FE-02') ? 0 : 1);
  }

  let bookId = '';
  let emptyBookId = '';
  let otherBookId = '';
  let personalActivityId = '';
  let boundActivityId = '';

  try {
    const book = await api('/books', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9readfe02-book') },
      body: {
        title: '边看边录文本书',
        contentText: '第一章 朗读正文。\n请边看边录。',
      },
    });
    assert(okEnvelope(book.json), `create book: ${JSON.stringify(book.json)}`);
    bookId = book.json.data.id;

    const empty = await api('/books', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9readfe02-empty') },
      body: { title: '无正文仍可打卡' },
    });
    assert(okEnvelope(empty.json), `empty book: ${JSON.stringify(empty.json)}`);
    emptyBookId = empty.json.data.id;

    const other = await api('/books', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9readfe02-other') },
      body: { title: '未绑定书' },
    });
    assert(okEnvelope(other.json), `other book: ${JSON.stringify(other.json)}`);
    otherBookId = other.json.data.id;
    r.pass('create-books', `text=${bookId} empty=${emptyBookId}`);
  } catch (error) {
    r.fail('create-books', error.message);
    process.exit(r.print('M9-READ-FE-02') ? 0 : 1);
  }

  try {
    const before = await api(`/books/${bookId}/read`, { token: owner.accessToken });
    assert(okEnvelope(before.json), `read before: ${JSON.stringify(before.json)}`);
    assert(before.json.data.contentText && before.json.data.contentText.includes('朗读正文'), 'contentText missing');
    assert(before.json.data.lastReadAt == null, `open should not set lastReadAt: ${before.json.data.lastReadAt}`);
    r.pass('read-no-stat', 'lastReadAt stays null after /read');
  } catch (error) {
    r.fail('read-no-stat', error.message);
  }

  try {
    const emptyRead = await api(`/books/${emptyBookId}/read`, { token: owner.accessToken });
    assert(okEnvelope(emptyRead.json), `empty read: ${JSON.stringify(emptyRead.json)}`);
    assert(emptyRead.json.data.contentText == null || emptyRead.json.data.contentText === '', 'empty text');
    assert(emptyRead.json.data.contentFile == null, 'empty file');
    r.pass('read-empty-content', emptyBookId);
  } catch (error) {
    r.fail('read-empty-content', error.message);
  }

  try {
    const forged = await api(`/books/${randomUUID()}/read`, { token: owner.accessToken });
    assert(
      forged.status === 404 && forged.json.code === 'RESOURCE_NOT_FOUND',
      `forged book: ${JSON.stringify(forged.json)}`,
    );
    const forgedAccess = await api(`/books/${randomUUID()}/content/access`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    assert(
      forgedAccess.status === 404 && forgedAccess.json.code === 'RESOURCE_NOT_FOUND',
      `forged access: ${JSON.stringify(forgedAccess.json)}`,
    );
    r.pass('read-authz-404', 'forged id → 404');
  } catch (error) {
    r.fail('read-authz-404', error.message);
  }

  try {
    personalActivityId = await createPublishedActivity(owner.accessToken, 'M9READFE02个人朗读');
    r.pass('personal-audio-activity', personalActivityId);
  } catch (error) {
    r.fail('personal-audio-activity', error.message);
    process.exit(r.print('M9-READ-FE-02') ? 0 : 1);
  }

  try {
    const audio = await uploadAudio(owner.accessToken, personalActivityId, 3200);
    const key = idem('m9readfe02-personal');
    const created = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': key },
      body: {
        activityId: personalActivityId,
        bookId,
        fileIds: [audio.fileId],
        batchId: audio.batchId,
      },
    });
    assert(okEnvelope(created.json), `personal submit: ${JSON.stringify(created.json)}`);
    assert(
      created.json.data.bookId === bookId || created.json.data.id,
      'expected bookId on checkin',
    );

    const after = await api(`/books/${bookId}/read`, { token: owner.accessToken });
    assert(okEnvelope(after.json), `read after: ${JSON.stringify(after.json)}`);
    assert(after.json.data.lastReadAt, `lastReadAt should update after VALID checkin`);
    r.pass('personal-book-checkin-lastReadAt', after.json.data.lastReadAt);
  } catch (error) {
    r.fail('personal-book-checkin-lastReadAt', error.message);
  }

  try {
    const emptyAudio = await uploadAudio(owner.accessToken, personalActivityId, 3300);
    const emptySubmit = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9readfe02-empty-ck') },
      body: {
        activityId: personalActivityId,
        bookId: emptyBookId,
        fileIds: [emptyAudio.fileId],
        batchId: emptyAudio.batchId,
      },
    });
    assert(okEnvelope(emptySubmit.json), `empty-book submit: ${JSON.stringify(emptySubmit.json)}`);
    r.pass('empty-content-still-checkin', emptySubmit.json.data.id);
  } catch (error) {
    r.fail('empty-content-still-checkin', error.message);
  }

  let boundReady = false;
  try {
    const group = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9readfe02-g') },
      body: {
        name: 'M9READFE02共读圈',
        visibility: 'DISCOVERABLE',
        joinPolicy: 'DIRECT',
        showMemberList: true,
      },
    });
    assert(okEnvelope(group.json), `group: ${JSON.stringify(group.json)}`);
    const groupId = group.json.data.id;
    const shelf = await api(`/groups/${groupId}/books`, {
      method: 'POST',
      token: owner.accessToken,
      body: { bookId },
    });
    assert(okEnvelope(shelf.json), `shelf: ${JSON.stringify(shelf.json)}`);
    boundActivityId = await createPublishedActivity(owner.accessToken, 'M9READFE02绑书朗读', groupId);
    const bind = await api(`/activities/${boundActivityId}/books`, {
      method: 'POST',
      token: owner.accessToken,
      body: { bookId },
    });
    assert(okEnvelope(bind.json), `bind: ${JSON.stringify(bind.json)}`);
    boundReady = true;
    r.pass('bound-activity', `${boundActivityId} book=${bookId}`);
  } catch (error) {
    r.fail('bound-activity', error.message);
  }

  if (boundReady && boundActivityId && bookId) {
    try {
      const audio = await uploadAudio(owner.accessToken, boundActivityId, 3400);
      const wrong = await api('/checkins', {
        method: 'POST',
        token: owner.accessToken,
        headers: { 'Idempotency-Key': idem('m9readfe02-wrong') },
        body: {
          activityId: boundActivityId,
          bookId: otherBookId,
          fileIds: [audio.fileId],
          batchId: audio.batchId,
        },
      });
      assert(
        wrong.status === 400 && wrong.json.code === 'BOOK_NOT_IN_ACTIVITY',
        `BOOK_NOT_IN_ACTIVITY: ${JSON.stringify(wrong.json)}`,
      );

      const okAudio = await uploadAudio(owner.accessToken, boundActivityId, 3600);
      const ok = await api('/checkins', {
        method: 'POST',
        token: owner.accessToken,
        headers: { 'Idempotency-Key': idem('m9readfe02-boundok') },
        body: {
          activityId: boundActivityId,
          bookId,
          fileIds: [okAudio.fileId],
          batchId: okAudio.batchId,
        },
      });
      assert(okEnvelope(ok.json), `bound submit: ${JSON.stringify(ok.json)}`);
      r.pass('prefill-book-gate', `${ok.json.data.id} + BOOK_NOT_IN_ACTIVITY`);
    } catch (error) {
      r.fail('prefill-book-gate', error.message);
    }
  }

  process.exit(r.print('M9-READ-FE-02') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
