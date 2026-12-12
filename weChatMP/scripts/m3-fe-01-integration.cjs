/**
 * M3-FE-01 图片/文件附件上传本机接口联调。
 * 对齐 services/uploads.ts、utils/cos-put.ts 与 backend/docs/upload-contract.md。
 * 用法：node scripts/m3-fe-01-integration.cjs
 *
 * 真机选择器/预览属手工；本脚本覆盖 local grant 会话、PUT、complete、cancel、鉴权与上限。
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
  checkinRules,
  isoIn,
  BASE,
} = require('./lib/m2-integration-common.cjs');

const ORIGIN = BASE.replace(/\/api\/v1$/, '');
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const TXT = Buffer.from('hello-easyhe-upload\n', 'utf8');

async function putLocal(token, uploadUrl, mimeType, bytes) {
  const res = await fetch(`${ORIGIN}${uploadUrl}`, {
    method: 'PUT',
    headers: {
      'content-type': mimeType,
      Authorization: `Bearer ${token}`,
    },
    body: bytes,
  });
  assert(res.ok, `local PUT ${res.status} ${await res.text()}`);
}

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M3-FE-01') ? 0 : 1);
  }

  let owner;
  let outsider;
  try {
    owner = await login(uid('m3fe01-owner'));
    outsider = await login(uid('m3fe01-out'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M3-FE-01') ? 0 : 1);
  }

  let activityId = '';
  try {
    const act = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m3fe01-act') },
      body: {
        type: 'CHECKIN',
        title: 'M3FE01附件联调',
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        rules: checkinRules(),
      },
    });
    assert(okEnvelope(act.json), `create: ${JSON.stringify(act.json)}`);
    activityId = act.json.data.id;
    const published = await api(`/activities/${activityId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    assert(okEnvelope(published.json), `publish: ${JSON.stringify(published.json)}`);
    r.pass('activity-ready', activityId);
  } catch (error) {
    r.fail('activity-ready', error.message);
    process.exit(r.print('M3-FE-01') ? 0 : 1);
  }

  const batchId = randomUUID();

  try {
    const key = idem('m3fe01-img');
    const body = {
      activityId,
      batchId,
      category: 'IMAGE',
      originalName: 'photo.png',
      mimeType: 'image/png',
      sizeBytes: PNG.length,
    };
    const created = await api('/uploads/sessions', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': key },
      body,
    });
    assert(okEnvelope(created.json), `image session: ${JSON.stringify(created.json)}`);
    const session = created.json.data;
    assert(session.grant?.mode === 'local', `grant.mode=${session.grant?.mode}`);
    assert(session.grant.uploadUrl, 'uploadUrl required');
    assert(!JSON.stringify(session).includes('SecretKey'), 'no secret leak');

    const replay = await api('/uploads/sessions', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': key },
      body,
    });
    assert(okEnvelope(replay.json), `idempotent: ${JSON.stringify(replay.json)}`);
    assert(replay.json.data.id === session.id, 'session id mismatch');

    const conflict = await api('/uploads/sessions', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': key },
      body: { ...body, sizeBytes: PNG.length + 1 },
    });
    assert(conflict.status === 409 || conflict.json.code === 'CONFLICT', `idempotent conflict: ${JSON.stringify(conflict.json)}`);

    await putLocal(owner.accessToken, session.grant.uploadUrl, 'image/png', PNG);
    const completed = await api(`/uploads/sessions/${session.id}/complete`, {
      method: 'POST',
      token: owner.accessToken,
    });
    assert(okEnvelope(completed.json), `complete: ${JSON.stringify(completed.json)}`);
    assert(completed.json.data.status === 'UPLOADED' || completed.json.data.fileId, 'UPLOADED/fileId');
    const again = await api(`/uploads/sessions/${session.id}/complete`, {
      method: 'POST',
      token: owner.accessToken,
    });
    assert(okEnvelope(again.json), `complete replay: ${JSON.stringify(again.json)}`);
    r.pass('image-upload-complete', `${session.id} file=${completed.json.data.fileId || '-'}`);
  } catch (error) {
    r.fail('image-upload-complete', error.message);
  }

  try {
    const doc = await api('/uploads/sessions', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m3fe01-doc') },
      body: {
        activityId,
        batchId,
        category: 'DOCUMENT',
        originalName: 'note.txt',
        mimeType: 'text/plain',
        sizeBytes: TXT.length,
      },
    });
    assert(okEnvelope(doc.json), `doc session: ${JSON.stringify(doc.json)}`);
    await putLocal(owner.accessToken, doc.json.data.grant.uploadUrl, 'text/plain', TXT);
    const completed = await api(`/uploads/sessions/${doc.json.data.id}/complete`, {
      method: 'POST',
      token: owner.accessToken,
    });
    assert(okEnvelope(completed.json), `doc complete: ${JSON.stringify(completed.json)}`);
    r.pass('document-upload-complete', doc.json.data.id);
  } catch (error) {
    r.fail('document-upload-complete', error.message);
  }

  try {
    const pending = await api('/uploads/sessions', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m3fe01-cancel') },
      body: {
        activityId,
        batchId: randomUUID(),
        category: 'IMAGE',
        originalName: 'cancel.png',
        mimeType: 'image/png',
        sizeBytes: PNG.length,
      },
    });
    assert(okEnvelope(pending.json), `cancel session: ${JSON.stringify(pending.json)}`);
    const canceled = await api(`/uploads/sessions/${pending.json.data.id}/cancel`, {
      method: 'POST',
      token: owner.accessToken,
    });
    assert(okEnvelope(canceled.json), `cancel: ${JSON.stringify(canceled.json)}`);
    const again = await api(`/uploads/sessions/${pending.json.data.id}/cancel`, {
      method: 'POST',
      token: owner.accessToken,
    });
    assert(okEnvelope(again.json), `cancel idempotent: ${JSON.stringify(again.json)}`);
    r.pass('cancel-session', pending.json.data.id);
  } catch (error) {
    r.fail('cancel-session', error.message);
  }

  try {
    const tooBig = await api('/uploads/sessions', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m3fe01-big') },
      body: {
        activityId,
        batchId: randomUUID(),
        category: 'IMAGE',
        originalName: 'big.png',
        mimeType: 'image/png',
        sizeBytes: 10 * 1024 * 1024 + 1,
      },
    });
    assert(
      tooBig.status === 400 || tooBig.json.code === 'VALIDATION_FAILED',
      `oversize: ${JSON.stringify(tooBig.json)}`,
    );

    const badName = await api('/uploads/sessions', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m3fe01-path') },
      body: {
        activityId,
        batchId: randomUUID(),
        category: 'IMAGE',
        originalName: '../escape.png',
        mimeType: 'image/png',
        sizeBytes: 8,
      },
    });
    assert(
      badName.status === 400 || badName.json.code === 'VALIDATION_FAILED',
      `bad name: ${JSON.stringify(badName.json)}`,
    );
    r.pass('policy-reject', `${tooBig.json.code}/${badName.json.code}`);
  } catch (error) {
    r.fail('policy-reject', error.message);
  }

  try {
    const denied = await api('/uploads/sessions', {
      method: 'POST',
      token: outsider.accessToken,
      headers: { 'Idempotency-Key': idem('m3fe01-out') },
      body: {
        activityId,
        batchId: randomUUID(),
        category: 'IMAGE',
        originalName: 'x.png',
        mimeType: 'image/png',
        sizeBytes: PNG.length,
      },
    });
    assert(
      denied.status === 404 || denied.json.code === 'RESOURCE_NOT_FOUND',
      `outsider: ${JSON.stringify(denied.json)}`,
    );
    r.pass('outsider-denied', denied.json.code || String(denied.status));
  } catch (error) {
    r.fail('outsider-denied', error.message);
  }

  try {
    const incomplete = await api('/uploads/sessions', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m3fe01-early') },
      body: {
        activityId,
        batchId: randomUUID(),
        category: 'IMAGE',
        originalName: 'early.png',
        mimeType: 'image/png',
        sizeBytes: PNG.length,
      },
    });
    assert(okEnvelope(incomplete.json), `early session: ${JSON.stringify(incomplete.json)}`);
    const early = await api(`/uploads/sessions/${incomplete.json.data.id}/complete`, {
      method: 'POST',
      token: owner.accessToken,
    });
    assert(
      early.status === 409 || early.json.code === 'CONFLICT',
      `complete without put: ${JSON.stringify(early.json)}`,
    );
    r.pass('complete-without-put', early.json.code || String(early.status));
  } catch (error) {
    r.fail('complete-without-put', error.message);
  }

  process.exit(r.print('M3-FE-01') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
