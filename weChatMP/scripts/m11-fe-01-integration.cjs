/**
 * M11-FE-01 圈主/管理员成员录音播放本机联调。
 * 对齐 services/group-member-checkins.ts 与
 * backend/docs/m11-be-02-audio-access-contract.md / group-member-checkin-contract.md。
 *
 * 用法：node scripts/m11-fe-01-integration.cjs
 * 前置：backend start:dev，Postgres/Redis 健康，COS_MODE=local，local 登录可用。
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
    headers: { 'Idempotency-Key': idem('m11fe01-up') },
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
  assert(!/objectKey|tmpSecret|sessionToken|SecretId|SecretKey/i.test(text), `${label} leaked storage secrets`);
}

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M11-FE-01') ? 0 : 1);
  }

  let owner;
  let admin;
  let member;
  let outsider;
  try {
    owner = await login(uid('m11fe01-owner'));
    admin = await login(uid('m11fe01-admin'));
    member = await login(uid('m11fe01-member'));
    outsider = await login(uid('m11fe01-out'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M11-FE-01') ? 0 : 1);
  }

  let groupId = '';
  let activityId = '';
  let textActivityId = '';
  let audioSubmissionId = '';
  let textSubmissionId = '';
  let fileId = '';

  try {
    const group = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m11fe01-g') },
      body: {
        name: 'M11FE01圈主听录音',
        visibility: 'DISCOVERABLE',
        joinPolicy: 'DIRECT',
        showMemberList: true,
      },
    });
    assert(okEnvelope(group.json), `group: ${JSON.stringify(group.json)}`);
    groupId = group.json.data.id;

    for (const user of [admin, member]) {
      const join = await api(`/groups/${groupId}/applications`, {
        method: 'POST',
        token: user.accessToken,
        body: {},
      });
      assert(
        okEnvelope(join.json) || join.status === 200 || join.status === 201,
        `join: ${JSON.stringify(join.json)}`,
      );
    }

    const promote = await api(`/groups/${groupId}/admins/${admin.user.id}`, {
      method: 'PUT',
      token: owner.accessToken,
    });
    assert(okEnvelope(promote.json) || promote.status === 200, `promote admin: ${JSON.stringify(promote.json)}`);
    assert(promote.json.data?.role === 'ADMIN' || promote.status === 200, 'admin role');

    const act = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m11fe01-act') },
      body: {
        type: 'CHECKIN',
        title: 'M11FE01录音打卡',
        groupId,
        joinPolicy: 'DIRECT',
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        rules: audioRules(false),
      },
    });
    assert(okEnvelope(act.json), `activity: ${JSON.stringify(act.json)}`);
    activityId = act.json.data.id;
    const published = await api(`/activities/${activityId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    assert(okEnvelope(published.json), `publish: ${JSON.stringify(published.json)}`);

    const textAct = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m11fe01-text') },
      body: {
        type: 'CHECKIN',
        title: 'M11FE01图文打卡',
        groupId,
        joinPolicy: 'DIRECT',
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        rules: textOnlyRules(),
      },
    });
    assert(okEnvelope(textAct.json), `text activity: ${JSON.stringify(textAct.json)}`);
    textActivityId = textAct.json.data.id;
    const textPublished = await api(`/activities/${textActivityId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    assert(okEnvelope(textPublished.json), `text publish: ${JSON.stringify(textPublished.json)}`);

    for (const targetActivityId of [activityId, textActivityId]) {
      const invite = await api('/invites', {
        method: 'POST',
        token: owner.accessToken,
        headers: { 'Idempotency-Key': idem(`m11fe01-inv-${targetActivityId.slice(0, 8)}`) },
        body: { targetType: 'ACTIVITY', targetId: targetActivityId },
      });
      assert(okEnvelope(invite.json), `invite: ${JSON.stringify(invite.json)}`);
      const joined = await api('/invites/join', {
        method: 'POST',
        token: member.accessToken,
        body: { code: invite.json.data.code },
      });
      assert(
        okEnvelope(joined.json) || joined.status === 200,
        `activity join: ${JSON.stringify(joined.json)}`,
      );
    }

    r.pass('seed-group-activities', groupId);
  } catch (error) {
    r.fail('seed-group-activities', error.message);
    process.exit(r.print('M11-FE-01') ? 0 : 1);
  }

  try {
    const audio = await uploadAudio(member.accessToken, activityId, 3500);
    fileId = audio.fileId;
    const submitted = await api('/checkins', {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m11fe01-ck-audio') },
      body: {
        activityId,
        fileIds: [audio.fileId],
        batchId: audio.batchId,
        text: '成员朗读一段',
      },
    });
    assert(okEnvelope(submitted.json), `audio checkin: ${JSON.stringify(submitted.json)}`);
    audioSubmissionId = submitted.json.data.id;

    const textCk = await api('/checkins', {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m11fe01-ck-text') },
      body: { activityId: textActivityId, title: '联调打卡', text: '仅图文无录音' },
    });
    assert(okEnvelope(textCk.json), `text checkin: ${JSON.stringify(textCk.json)}`);
    textSubmissionId = textCk.json.data.id;
    r.pass('seed-member-submissions', `audio=${audioSubmissionId} text=${textSubmissionId}`);
  } catch (error) {
    r.fail('seed-member-submissions', error.message);
    process.exit(r.print('M11-FE-01') ? 0 : 1);
  }

  try {
    const list = await api(
      `/groups/${groupId}/members/${member.user.id}/checkins?page=1&pageSize=20`,
      { token: owner.accessToken },
    );
    assert(okEnvelope(list.json), `list: ${JSON.stringify(list.json)}`);
    const items = list.json.data.items || [];
    const audioRow = items.find((row) => row.submissionId === audioSubmissionId);
    const textRow = items.find((row) => row.submissionId === textSubmissionId);
    assert(audioRow, 'audio submission missing');
    assert(textRow, 'text submission missing');
    assert(audioRow.audioAvailable === true, 'audioAvailable true');
    assert(audioRow.recordingCount >= 1, 'recordingCount');
    assert(audioRow.totalAudioDurationMs >= 3000, `duration ${audioRow.totalAudioDurationMs}`);
    assert(textRow.audioAvailable === false, 'text row no audio');
    assertNoLeak(list.json.data, 'list');
    r.pass('owner-list-audio-summary', `count=${audioRow.recordingCount}`);
  } catch (error) {
    r.fail('owner-list-audio-summary', error.message);
  }

  try {
    const detail = await api(`/groups/${groupId}/checkins/${audioSubmissionId}`, {
      token: owner.accessToken,
    });
    assert(okEnvelope(detail.json), `detail: ${JSON.stringify(detail.json)}`);
    const d = detail.json.data;
    assert(d.audioAvailable === true, 'detail audioAvailable');
    assert(Array.isArray(d.audios) && d.audios.length >= 1, 'audios present');
    assert(d.audios[0].fileId === fileId, 'fileId match');
    assert(d.audios[0].canPlay === true, 'canPlay');
    assert(!(d.files || []).some((f) => f.category === 'AUDIO'), 'files hide AUDIO');
    assertNoLeak(d, 'detail');

    const textDetail = await api(`/groups/${groupId}/checkins/${textSubmissionId}`, {
      token: owner.accessToken,
    });
    assert(okEnvelope(textDetail.json), `text detail: ${JSON.stringify(textDetail.json)}`);
    assert(textDetail.json.data.audioAvailable === false, 'text no audio');
    assert((textDetail.json.data.audios || []).length === 0, 'text audios empty');
    r.pass('owner-detail-audios', `fileId=${fileId}`);
  } catch (error) {
    r.fail('owner-detail-audios', error.message);
  }

  try {
    const access = await api(
      `/groups/${groupId}/checkins/${audioSubmissionId}/audio/${fileId}/access`,
      { method: 'POST', token: owner.accessToken },
    );
    assert(okEnvelope(access.json), `access: ${JSON.stringify(access.json)}`);
    const data = access.json.data;
    assert(data.mode === 'PREVIEW', 'mode PREVIEW');
    assert(data.url, 'url required');
    assert(data.expiresAt, 'expiresAt required');
    assert(data.fileId === fileId, 'access fileId');
    const absolute = /^https?:\/\//i.test(data.url) ? data.url : `${ORIGIN}${data.url}`;
    const media = await fetch(absolute, {
      headers: { Authorization: `Bearer ${owner.accessToken}` },
    });
    assert(media.ok, `preview fetch ${media.status}`);
    const buf = Buffer.from(await media.arrayBuffer());
    assert(buf.length > 0, 'empty preview body');

    const adminAccess = await api(
      `/groups/${groupId}/checkins/${audioSubmissionId}/audio/${fileId}/access`,
      { method: 'POST', token: admin.accessToken },
    );
    assert(okEnvelope(adminAccess.json), `admin access: ${JSON.stringify(adminAccess.json)}`);
    r.pass('owner-admin-preview', `bytes=${buf.length}`);
  } catch (error) {
    r.fail('owner-admin-preview', error.message);
  }

  try {
    const deniedList = await api(
      `/groups/${groupId}/members/${member.user.id}/checkins?page=1&pageSize=20`,
      { token: member.accessToken },
    );
    assert(
      deniedList.status === 403 || deniedList.json.code === 'FORBIDDEN',
      `member list: ${JSON.stringify(deniedList.json)}`,
    );

    const deniedAccess = await api(
      `/groups/${groupId}/checkins/${audioSubmissionId}/audio/${fileId}/access`,
      { method: 'POST', token: member.accessToken },
    );
    assert(
      deniedAccess.status === 403 || deniedAccess.json.code === 'FORBIDDEN',
      `member access: ${JSON.stringify(deniedAccess.json)}`,
    );

    const outAccess = await api(
      `/groups/${groupId}/checkins/${audioSubmissionId}/audio/${fileId}/access`,
      { method: 'POST', token: outsider.accessToken },
    );
    assert(
      outAccess.status === 403 ||
        outAccess.status === 404 ||
        outAccess.json.code === 'FORBIDDEN' ||
        outAccess.json.code === 'RESOURCE_NOT_FOUND',
      `outsider access: ${JSON.stringify(outAccess.json)}`,
    );
    r.pass('role-denied', 'member/outsider blocked');
  } catch (error) {
    r.fail('role-denied', error.message);
  }

  try {
    const logs = await api(`/groups/${groupId}/management-logs?page=1&pageSize=20`, {
      token: owner.accessToken,
    });
    assert(okEnvelope(logs.json), `logs: ${JSON.stringify(logs.json)}`);
    const items = logs.json.data.items || logs.json.data || [];
    const hit = (Array.isArray(items) ? items : []).find(
      (row) => row.action === 'AUDIO_PREVIEW_GRANTED',
    );
    assert(hit, `missing AUDIO_PREVIEW_GRANTED: ${JSON.stringify(logs.json.data)}`);
    const after = hit.afterState || {};
    assert(after.submissionId === audioSubmissionId || after.fileId === fileId, 'audit target');
    const leakText = JSON.stringify(hit);
    assert(!/signed|SecretKey|objectKey/i.test(leakText), 'audit must not leak url/key');
    r.pass('audit-preview-granted', hit.action);
  } catch (error) {
    r.fail('audit-preview-granted', error.message);
  }

  process.exit(r.print('M11-FE-01') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
