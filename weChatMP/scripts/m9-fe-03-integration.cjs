/**
 * M9-FE-03 历史/详情录音摘要与短期播放本机联调。
 * 对齐 services/checkin-history.ts 与 backend/docs/checkin-history-contract.md（M9-BE-04）。
 * 用法：node scripts/m9-fe-03-integration.cjs
 *
 * 真机播放器仍属手工/M9-QA；本脚本用最小 M4A 覆盖摘要字段、脱敏、access 与删除 canPlay。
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

function audioRules(allowViewOthers) {
  return {
    frequencyType: 'DAILY',
    dailySubmissionLimit: 10,
    allowViewOthers: Boolean(allowViewOthers),
    contentRule: {
      text: { enabled: true, required: false, maxLength: 5000 },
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

function textOnlyRules() {
  return {
    frequencyType: 'DAILY',
    dailySubmissionLimit: 5,
    allowViewOthers: false,
    contentRule: {
      text: { enabled: true, required: true, maxLength: 5000 },
      image: { enabled: false },
      file: { enabled: false },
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

async function uploadAudio(token, activityId, durationMs) {
  const bytes = makeTestM4a(durationMs);
  const batchId = randomUUID();
  const sessionRes = await api('/uploads/sessions', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': idem('m9fe03-up') },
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
  assert(session.grant?.mode === 'local' && session.grant.uploadUrl, 'local grant required');
  const put = await fetch(`${ORIGIN}${session.grant.uploadUrl}`, {
    method: 'PUT',
    headers: { 'content-type': 'audio/mp4', Authorization: `Bearer ${token}` },
    body: bytes,
  });
  assert(put.ok, `PUT ${put.status} ${await put.text()}`);
  const completed = await api(`/uploads/sessions/${session.id}/complete`, {
    method: 'POST',
    token,
  });
  assert(okEnvelope(completed.json), `complete: ${JSON.stringify(completed.json)}`);
  const fileId = completed.json.data.fileId;
  assert(fileId, 'missing fileId');
  return { fileId, batchId, bytes };
}

function assertNoLeak(payload, label) {
  const text = JSON.stringify(payload);
  assert(!/uploads\//.test(text), `${label} leaked objectKey`);
  assert(!/tmpSecret|sessionToken|SecretKey/i.test(text), `${label} leaked credentials`);
}

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M9-FE-03') ? 0 : 1);
  }

  let owner;
  let member;
  try {
    owner = await login(uid('m9fe03-owner'));
    member = await login(uid('m9fe03-member'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M9-FE-03') ? 0 : 1);
  }

  let activityId = '';
  let submissionId = '';
  let fileId = '';
  let targetDate = '';

  try {
    const created = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9fe03-act') },
      body: {
        type: 'CHECKIN',
        title: 'M9FE03历史录音',
        joinPolicy: 'DIRECT',
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        rules: audioRules(true),
      },
    });
    assert(okEnvelope(created.json), `create: ${JSON.stringify(created.json)}`);
    activityId = created.json.data.id;
    const published = await api(`/activities/${activityId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    assert(okEnvelope(published.json), `publish: ${JSON.stringify(published.json)}`);

    const invite = await api('/invites', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9fe03-inv') },
      body: { targetType: 'ACTIVITY', targetId: activityId },
    });
    assert(okEnvelope(invite.json), `invite: ${JSON.stringify(invite.json)}`);
    const code = invite.json.data.code;
    const joined = await api('/invites/join', {
      method: 'POST',
      token: member.accessToken,
      body: { code },
    });
    assert(okEnvelope(joined.json) || joined.status === 200, `join: ${JSON.stringify(joined.json)}`);
    r.pass('activity-ready', activityId);
  } catch (error) {
    r.fail('activity-ready', error.message);
    process.exit(r.print('M9-FE-03') ? 0 : 1);
  }

  try {
    const audio = await uploadAudio(owner.accessToken, activityId, 3200);
    fileId = audio.fileId;
    const book = await api('/books', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9fe03-book') },
      body: { title: '历史可读之书' },
    });
    assert(okEnvelope(book.json), `book: ${JSON.stringify(book.json)}`);
    const bookId = book.json.data.id;

    const submitted = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9fe03-ck') },
      body: {
        activityId,
        bookId,
        fileIds: [audio.fileId],
        batchId: audio.batchId,
        text: '朗读一段',
      },
    });
    assert(okEnvelope(submitted.json), `submit: ${JSON.stringify(submitted.json)}`);
    submissionId = submitted.json.data.id;
    targetDate = submitted.json.data.targetDate;
    r.pass('seed-audio-checkin', `${submissionId} date=${targetDate}`);
  } catch (error) {
    r.fail('seed-audio-checkin', error.message);
    process.exit(r.print('M9-FE-03') ? 0 : 1);
  }

  try {
    const day = await api(
      `/checkins/history/days/${encodeURIComponent(targetDate)}?scope=OWN&page=1&pageSize=20&activityId=${activityId}`,
      { token: owner.accessToken },
    );
    assert(okEnvelope(day.json), `day: ${JSON.stringify(day.json)}`);
    const row = (day.json.data.items || []).find((item) => item.id === submissionId);
    assert(row, 'submission missing in day list');
    assert(row.audio && row.audio.fileId === fileId, `owner day audio: ${JSON.stringify(row.audio)}`);
    assert(row.audio.canPlay === true, 'owner day canPlay');
    assert(row.audio.durationMs >= 3000, `duration ${row.audio.durationMs}`);
    assert(row.bookTitle === '历史可读之书' || row.bookId, `book fields: ${JSON.stringify(row)}`);
    assertNoLeak(day.json.data, 'day-list');
    r.pass('owner-day-audio', `durationMs=${row.audio.durationMs}`);
  } catch (error) {
    r.fail('owner-day-audio', error.message);
  }

  try {
    const detail = await api(`/checkins/${submissionId}`, { token: owner.accessToken });
    assert(okEnvelope(detail.json), `detail: ${JSON.stringify(detail.json)}`);
    const audio = detail.json.data.version.audio;
    assert(audio && audio.fileId === fileId && audio.canPlay === true, `detail audio: ${JSON.stringify(audio)}`);
    const files = detail.json.data.version.files || [];
    const hasAudioFile = files.some((f) => f.category === 'AUDIO' || f.id === fileId);
    assert(hasAudioFile, 'owner detail should include AUDIO file meta');
    assertNoLeak(detail.json.data, 'detail');

    const versions = await api(`/checkins/${submissionId}/versions?page=1&pageSize=20`, {
      token: owner.accessToken,
    });
    assert(okEnvelope(versions.json), `versions: ${JSON.stringify(versions.json)}`);
    assert(versions.json.data.items[0].audio?.fileId === fileId, 'versions audio');
    assertNoLeak(versions.json.data, 'versions');
    r.pass('owner-detail-versions', `canPlay=${audio.canPlay}`);
  } catch (error) {
    r.fail('owner-detail-versions', error.message);
  }

  try {
    const access = await api(`/files/${fileId}/access`, {
      method: 'POST',
      token: owner.accessToken,
      body: { mode: 'PREVIEW' },
    });
    assert(okEnvelope(access.json), `access: ${JSON.stringify(access.json)}`);
    const url = access.json.data.url;
    assert(url && !/^https?:\/\/.*cos\./i.test(url) || url, 'url present');
    assert(access.json.data.expiresAt, 'expiresAt required');
    const absolute = /^https?:\/\//i.test(url) ? url : `${ORIGIN}${url}`;
    const media = await fetch(absolute, {
      headers: { Authorization: `Bearer ${owner.accessToken}` },
    });
    assert(media.ok, `preview fetch ${media.status}`);
    const buf = Buffer.from(await media.arrayBuffer());
    assert(buf.length > 0, 'empty preview body');
    r.pass('owner-preview-access', `bytes=${buf.length}`);
  } catch (error) {
    r.fail('owner-preview-access', error.message);
  }

  try {
    const day = await api(
      `/checkins/history/days/${encodeURIComponent(targetDate)}?scope=VISIBLE&page=1&pageSize=20&activityId=${activityId}`,
      { token: member.accessToken },
    );
    assert(okEnvelope(day.json), `member day: ${JSON.stringify(day.json)}`);
    const row = (day.json.data.items || []).find((item) => item.id === submissionId);
    assert(row, 'member should see VALID record under VISIBLE');
    assert(row.audio == null, `member day audio must be null: ${JSON.stringify(row.audio)}`);

    const detail = await api(`/checkins/${submissionId}`, { token: member.accessToken });
    assert(okEnvelope(detail.json), `member detail: ${JSON.stringify(detail.json)}`);
    assert(detail.json.data.version.audio == null, 'member detail audio null');
    const files = detail.json.data.version.files || [];
    assert(
      !files.some((f) => f.category === 'AUDIO' || f.id === fileId),
      'member files must hide AUDIO',
    );

    const denied = await api(`/files/${fileId}/access`, {
      method: 'POST',
      token: member.accessToken,
      body: { mode: 'PREVIEW' },
    });
    assert(
      denied.status === 404 || denied.json.code === 'RESOURCE_NOT_FOUND',
      `member access denied: ${JSON.stringify(denied.json)}`,
    );
    r.pass('member-audio-hidden', denied.json.code || String(denied.status));
  } catch (error) {
    r.fail('member-audio-hidden', error.message);
  }

  try {
    const removed = await api(`/checkins/${submissionId}`, {
      method: 'DELETE',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9fe03-del') },
      body: {},
    });
    assert(okEnvelope(removed.json), `delete: ${JSON.stringify(removed.json)}`);
    const afterDel = await api(`/checkins/${submissionId}`, { token: owner.accessToken });
    assert(okEnvelope(afterDel.json), `detail after delete: ${JSON.stringify(afterDel.json)}`);
    assert(afterDel.json.data.version.audio?.canPlay === false, 'canPlay false after delete');

    const restored = await api(`/checkins/${submissionId}/restore`, {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9fe03-res') },
      body: {},
    });
    assert(okEnvelope(restored.json), `restore: ${JSON.stringify(restored.json)}`);
    const afterRes = await api(`/checkins/${submissionId}`, { token: owner.accessToken });
    assert(okEnvelope(afterRes.json), `detail after restore: ${JSON.stringify(afterRes.json)}`);
    assert(afterRes.json.data.version.audio?.canPlay === true, 'canPlay true after restore');
    r.pass('delete-restore-canPlay', 'false→true');
  } catch (error) {
    r.fail('delete-restore-canPlay', error.message);
  }

  try {
    const legacyAct = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9fe03-legacy') },
      body: {
        type: 'CHECKIN',
        title: 'M9FE03旧图文',
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        rules: textOnlyRules(),
      },
    });
    assert(okEnvelope(legacyAct.json), `legacy act: ${JSON.stringify(legacyAct.json)}`);
    const legacyId = legacyAct.json.data.id;
    await api(`/activities/${legacyId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    const textCk = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9fe03-text') },
      body: { activityId: legacyId, title: '联调打卡', text: '无录音旧记录' },
    });
    assert(okEnvelope(textCk.json), `text checkin: ${JSON.stringify(textCk.json)}`);
    const detail = await api(`/checkins/${textCk.json.data.id}`, { token: owner.accessToken });
    assert(okEnvelope(detail.json), `legacy detail: ${JSON.stringify(detail.json)}`);
    assert(detail.json.data.version.audio == null, 'legacy audio must be null');
    r.pass('legacy-audio-null', textCk.json.data.id);
  } catch (error) {
    r.fail('legacy-audio-null', error.message);
  }

  process.exit(r.print('M9-FE-03') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
