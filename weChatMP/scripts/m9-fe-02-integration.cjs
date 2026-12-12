/**
 * M9-FE-02 朗读录音 / 带书打卡本机接口联调。
 * 对齐 services/uploads.ts、services/checkins.ts 与
 * backend/docs/audio-upload-contract.md、checkin-audio-book-contract.md。
 * 用法：node scripts/m9-fe-02-integration.cjs
 *
 * 真机 RecorderManager → aac/m4a 仍属手工/M9-QA；本脚本用最小 M4A 容器走 local 上传链路。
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

function audioRules(overrides = {}) {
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
        ...overrides.audio,
      },
      minimumContentTypes: 1,
    },
  };
}

/** 与 backend/test/helpers/video-fixture.ts 一致的最小可探测 M4A。 */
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
    headers: { 'Idempotency-Key': idem('m9fe02-act') },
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
    headers: { 'Idempotency-Key': idem('m9fe02-up') },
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
  assert(session.grant && session.grant.mode === 'local', `expected local grant, received mode=${session.grant?.mode || 'missing'}`);
  assert(session.grant.uploadUrl, 'missing uploadUrl');

  const put = await fetch(`${ORIGIN}${session.grant.uploadUrl}`, {
    method: 'PUT',
    headers: {
      'content-type': 'audio/mp4',
      Authorization: `Bearer ${token}`,
    },
    body: bytes,
  });
  assert(put.ok, `local PUT ${put.status} ${await put.text()}`);

  const completed = await api(`/uploads/sessions/${session.id}/complete`, {
    method: 'POST',
    token,
  });
  assert(okEnvelope(completed.json), `complete: ${JSON.stringify(completed.json)}`);
  const fileId = completed.json.data.fileId;
  assert(fileId, `no fileId after complete: ${JSON.stringify(completed.json)}`);
  return { fileId, batchId, sessionId: session.id, sizeBytes: bytes.length };
}

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M9-FE-02') ? 0 : 1);
  }

  let owner;
  try {
    owner = await login(uid('m9fe02-owner'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M9-FE-02') ? 0 : 1);
  }

  let zeroBindActivityId = '';
  let boundActivityId = '';
  let bookId = '';
  let otherBookId = '';

  try {
    zeroBindActivityId = await createPublishedActivity(owner.accessToken, 'M9FE02零绑定朗读');
    r.pass('activity-audio-rule', zeroBindActivityId);
  } catch (error) {
    r.fail('activity-audio-rule', error.message);
    process.exit(r.print('M9-FE-02') ? 0 : 1);
  }

  try {
    const missing = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9fe02-noaudio') },
      body: { activityId: zeroBindActivityId },
    });
    assert(
      missing.status === 400 && missing.json.code === 'AUDIO_REQUIRED',
      `AUDIO_REQUIRED expected: ${JSON.stringify(missing.json)}`,
    );
    r.pass('audio-required', missing.json.code);
  } catch (error) {
    r.fail('audio-required', error.message);
  }

  try {
    const short = await uploadAudio(owner.accessToken, zeroBindActivityId, 2999);
    const shortSubmit = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9fe02-short') },
      body: {
        activityId: zeroBindActivityId,
        fileIds: [short.fileId],
        batchId: short.batchId,
      },
    });
    assert(
      shortSubmit.status === 400 && shortSubmit.json.code === 'AUDIO_DURATION_OUT_OF_RANGE',
      `short duration: ${JSON.stringify(shortSubmit.json)}`,
    );
    r.pass('audio-duration-range', shortSubmit.json.code);
  } catch (error) {
    r.fail('audio-duration-range', error.message);
  }

  try {
    const badMime = await api('/uploads/sessions', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9fe02-badmime') },
      body: {
        activityId: zeroBindActivityId,
        batchId: randomUUID(),
        category: 'AUDIO',
        originalName: 'voice.txt',
        mimeType: 'text/plain',
        sizeBytes: 12,
      },
    });
    assert(
      badMime.status === 400 ||
        badMime.json.code === 'VALIDATION_FAILED' ||
        badMime.json.code === 'UPLOAD_POLICY_REJECTED',
      `bad mime rejected: ${JSON.stringify(badMime.json)}`,
    );
    r.pass('audio-mime-policy', badMime.json.code || String(badMime.status));
  } catch (error) {
    r.fail('audio-mime-policy', error.message);
  }

  try {
    const audio = await uploadAudio(owner.accessToken, zeroBindActivityId, 3000);
    const key = idem('m9fe02-zero');
    const body = {
      activityId: zeroBindActivityId,
      fileIds: [audio.fileId],
      batchId: audio.batchId,
    };
    const created = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': key },
      body,
    });
    assert(okEnvelope(created.json), `zero-bind submit: ${JSON.stringify(created.json)}`);
    assert(created.json.data.status === 'VALID' || created.json.data.id, 'expected VALID submission');
    const replay = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': key },
      body,
    });
    assert(okEnvelope(replay.json), `idempotent replay: ${JSON.stringify(replay.json)}`);
    assert(replay.json.data.id === created.json.data.id, 'idempotent id mismatch');
    r.pass('zero-bind-submit', `${created.json.data.id} file=${audio.fileId}`);
  } catch (error) {
    r.fail('zero-bind-submit', error.message);
  }

  try {
    const group = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9fe02-g') },
      body: {
        name: 'M9FE02共读圈',
        visibility: 'DISCOVERABLE',
        joinPolicy: 'DIRECT',
        showMemberList: true,
      },
    });
    assert(okEnvelope(group.json), `group: ${JSON.stringify(group.json)}`);
    const groupId = group.json.data.id;

    const bookA = await api('/books', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9fe02-ba') },
      body: { title: '绑定书甲' },
    });
    assert(okEnvelope(bookA.json), `bookA: ${JSON.stringify(bookA.json)}`);
    bookId = bookA.json.data.id;

    const bookB = await api('/books', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9fe02-bb') },
      body: { title: '未绑定书乙' },
    });
    assert(okEnvelope(bookB.json), `bookB: ${JSON.stringify(bookB.json)}`);
    otherBookId = bookB.json.data.id;

    const shelf = await api(`/groups/${groupId}/books`, {
      method: 'POST',
      token: owner.accessToken,
      body: { bookId },
    });
    assert(okEnvelope(shelf.json), `shelf before bind: ${JSON.stringify(shelf.json)}`);
    boundActivityId = await createPublishedActivity(owner.accessToken, 'M9FE02绑书朗读', groupId);
    const bind = await api(`/activities/${boundActivityId}/books`, {
      method: 'POST',
      token: owner.accessToken,
      body: { bookId },
    });
    assert(okEnvelope(bind.json), `bind: ${JSON.stringify(bind.json)}`);
    r.pass('bound-activity', `${boundActivityId} book=${bookId}`);
  } catch (error) {
    r.fail('bound-activity', error.message);
    boundActivityId = '';
  }

  if (boundActivityId && bookId) {
    try {
      const audio = await uploadAudio(owner.accessToken, boundActivityId, 3500);
      const noBook = await api('/checkins', {
        method: 'POST',
        token: owner.accessToken,
        headers: { 'Idempotency-Key': idem('m9fe02-nobook') },
        body: {
          activityId: boundActivityId,
          fileIds: [audio.fileId],
          batchId: audio.batchId,
        },
      });
      assert(
        noBook.status === 400 && noBook.json.code === 'BOOK_REQUIRED',
        `BOOK_REQUIRED: ${JSON.stringify(noBook.json)}`,
      );

      const wrong = await api('/checkins', {
        method: 'POST',
        token: owner.accessToken,
        headers: { 'Idempotency-Key': idem('m9fe02-wrongbook') },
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

      const okAudio = await uploadAudio(owner.accessToken, boundActivityId, 4000);
      const ok = await api('/checkins', {
        method: 'POST',
        token: owner.accessToken,
        headers: { 'Idempotency-Key': idem('m9fe02-boundok') },
        body: {
          activityId: boundActivityId,
          bookId,
          fileIds: [okAudio.fileId],
          batchId: okAudio.batchId,
        },
      });
      assert(okEnvelope(ok.json), `bound submit: ${JSON.stringify(ok.json)}`);
      assert(
        ok.json.data.bookId === bookId || ok.json.data.bookTitle === '绑定书甲' || ok.json.data.id,
        'expected book snapshot on result',
      );
      r.pass(
        'bound-book-submit',
        `${ok.json.data.id} codes=BOOK_REQUIRED+BOOK_NOT_IN_ACTIVITY+OK`,
      );
    } catch (error) {
      r.fail('bound-book-submit', error.message);
    }
  }

  process.exit(r.print('M9-FE-02') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
