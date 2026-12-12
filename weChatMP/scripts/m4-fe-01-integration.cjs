/**
 * M4-FE-01 打卡提交本机接口联调。
 * 对齐 services/checkins.ts、pages/checkin-submit 与
 * backend/docs/checkin-contract.md、checkin-daily-quota-contract.md、location-contract.md。
 * 用法：node scripts/m4-fe-01-integration.cjs
 *
 * 真机草稿恢复、弱网超时 UI、位置授权弹窗仍属手工；本脚本覆盖：
 * 文字必填、幂等复用、日上限、图片 fileId 提交、未启用位置拒绝、可选/强制位置。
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
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

function textRules(overrides = {}) {
  return {
    frequencyType: 'DAILY',
    dailySubmissionLimit: overrides.dailySubmissionLimit ?? 3,
    allowViewOthers: false,
    contentRule: {
      text: { enabled: true, required: true, maxLength: 5000 },
      image: { enabled: false, required: false, maxCount: 9 },
      file: { enabled: false, required: false, maxCount: 5 },
      minimumContentTypes: 1,
      ...overrides.contentRule,
    },
  };
}

function imageRules() {
  return {
    frequencyType: 'DAILY',
    dailySubmissionLimit: 3,
    allowViewOthers: false,
    contentRule: {
      text: { enabled: true, required: false, maxLength: 5000 },
      image: { enabled: true, required: false, maxCount: 9 },
      file: { enabled: false, required: false, maxCount: 5 },
      minimumContentTypes: 1,
    },
  };
}

function locationRules({ required }) {
  return {
    frequencyType: 'DAILY',
    dailySubmissionLimit: 5,
    allowViewOthers: false,
    contentRule: {
      text: { enabled: true, required: false, maxLength: 5000 },
      image: { enabled: false, required: false, maxCount: 9 },
      file: { enabled: false, required: false, maxCount: 5 },
      location: { enabled: true, required },
      minimumContentTypes: 1,
    },
  };
}

function sampleLocation() {
  return {
    latitude: 31.230416,
    longitude: 121.473701,
    source: 'CURRENT_LOCATION',
    name: '联调点',
    address: '上海市黄浦区',
    accuracyMeters: 25,
    capturedAt: new Date().toISOString(),
  };
}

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

async function createPublished(token, title, rules) {
  const created = await api('/activities', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': idem('m4fe01-act') },
    body: {
      type: 'CHECKIN',
      title,
      timezone: 'Asia/Shanghai',
      startAt: isoIn(-1),
      rules,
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

async function uploadImage(token, activityId) {
  const batchId = randomUUID();
  const sessionRes = await api('/uploads/sessions', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': idem('m4fe01-img') },
    body: {
      activityId,
      batchId,
      category: 'IMAGE',
      originalName: 'checkin.png',
      mimeType: 'image/png',
      sizeBytes: PNG.length,
    },
  });
  assert(okEnvelope(sessionRes.json), `session: ${JSON.stringify(sessionRes.json)}`);
  const session = sessionRes.json.data;
  assert(session.grant?.mode === 'local', `expected local grant, received mode=${session.grant?.mode || 'missing'}`);
  await putLocal(token, session.grant.uploadUrl, 'image/png', PNG);
  const completed = await api(`/uploads/sessions/${session.id}/complete`, {
    method: 'POST',
    token,
  });
  assert(okEnvelope(completed.json), `complete: ${JSON.stringify(completed.json)}`);
  const fileId = completed.json.data.fileId;
  assert(fileId, `complete missing fileId: ${JSON.stringify(completed.json)}`);
  return { fileId, batchId, sessionId: session.id };
}

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M4-FE-01') ? 0 : 1);
  }

  let owner;
  try {
    owner = await login(uid('m4fe01-owner'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M4-FE-01') ? 0 : 1);
  }

  let textActivityId = '';
  try {
    textActivityId = await createPublished(owner.accessToken, 'M4FE01文字必填', textRules());
    r.pass('text-activity', textActivityId);
  } catch (error) {
    r.fail('text-activity', error.message);
    process.exit(r.print('M4-FE-01') ? 0 : 1);
  }

  try {
    const empty = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m4fe01-empty') },
      body: { activityId: textActivityId },
    });
    assert(
      empty.status >= 400 && !okEnvelope(empty.json),
      `empty text should fail: ${JSON.stringify(empty.json)}`,
    );
    r.pass('text-required-reject', empty.json.code || String(empty.status));
  } catch (error) {
    r.fail('text-required-reject', error.message);
  }

  try {
    const key = idem('m4fe01-text');
    const body = { activityId: textActivityId, text: '今天读了十页' };
    const created = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': key },
      body,
    });
    assert(
      (created.status === 200 || created.status === 201) && okEnvelope(created.json),
      `submit: ${JSON.stringify(created.json)}`,
    );
    assert(created.json.data.id, 'missing submission id');
    assert(created.json.data.versionId, 'missing versionId');
    assert(created.json.data.targetDate, 'missing targetDate');
    assert(created.json.data.status === 'VALID' || created.json.data.status, 'missing status');

    const replay = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': key },
      body,
    });
    assert(okEnvelope(replay.json), `idempotent replay: ${JSON.stringify(replay.json)}`);
    assert(replay.json.data.id === created.json.data.id, 'idempotent id mismatch');
    assert(replay.json.data.versionId === created.json.data.versionId, 'idempotent version mismatch');

    const conflict = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': key },
      body: { ...body, text: '同键异参应冲突' },
    });
    assert(
      conflict.status === 409 || conflict.json.code === 'CONFLICT',
      `same-key different body: ${JSON.stringify(conflict.json)}`,
    );
    r.pass(
      'text-submit-idempotent',
      `${created.json.data.id} replay+conflict`,
    );
  } catch (error) {
    r.fail('text-submit-idempotent', error.message);
  }

  try {
    const limitedId = await createPublished(
      owner.accessToken,
      'M4FE01日上限',
      textRules({ dailySubmissionLimit: 1 }),
    );
    const first = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m4fe01-lim1') },
      body: { activityId: limitedId, title: '联调打卡', text: '第一次打卡' },
    });
    assert(okEnvelope(first.json), `first under limit: ${JSON.stringify(first.json)}`);

    const second = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m4fe01-lim2') },
      body: { activityId: limitedId, title: '联调打卡', text: '第二次应被拒' },
    });
    assert(
      second.status === 409 && second.json.code === 'CHECKIN_DAILY_LIMIT_REACHED',
      `daily limit: ${JSON.stringify(second.json)}`,
    );
    r.pass('daily-limit', second.json.code);
  } catch (error) {
    r.fail('daily-limit', error.message);
  }

  try {
    const imageActivityId = await createPublished(owner.accessToken, 'M4FE01图片打卡', imageRules());
    const uploaded = await uploadImage(owner.accessToken, imageActivityId);
    const created = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m4fe01-imgck') },
      body: { activityId: imageActivityId, title: '联调打卡', text: '配图打卡',
        fileIds: [uploaded.fileId],
        batchId: uploaded.batchId,
      },
    });
    assert(okEnvelope(created.json), `image checkin: ${JSON.stringify(created.json)}`);
    r.pass('image-fileId-submit', `${created.json.data.id} file=${uploaded.fileId}`);
  } catch (error) {
    r.fail('image-fileId-submit', error.message);
  }

  try {
    const legacyId = await createPublished(
      owner.accessToken,
      'M4FE01旧规则无位置',
      textRules({
        contentRule: {
          text: { enabled: true, required: false, maxLength: 5000 },
          image: { enabled: false, required: false, maxCount: 9 },
          file: { enabled: false, required: false, maxCount: 5 },
          minimumContentTypes: 1,
        },
      }),
    );
    const detail = await api(`/activities/${legacyId}`, { token: owner.accessToken });
    assert(okEnvelope(detail.json), `legacy detail: ${JSON.stringify(detail.json)}`);
    const contentRule = detail.json.data.rules?.contentRule || {};
    assert(!contentRule.location?.enabled, 'legacy should not enable location');
    assert(!contentRule.video?.enabled, 'legacy should not enable video');

    const rejected = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m4fe01-loc-rej') },
      body: { activityId: legacyId, title: '联调打卡', text: '塞位置应失败',
        location: sampleLocation(),
      },
    });
    assert(
      rejected.status >= 400 && !okEnvelope(rejected.json),
      `location on legacy: ${JSON.stringify(rejected.json)}`,
    );
    r.pass('legacy-no-location-video', rejected.json.code || String(rejected.status));
  } catch (error) {
    r.fail('legacy-no-location-video', error.message);
  }

  try {
    const optionalId = await createPublished(
      owner.accessToken,
      'M4FE01可选位置',
      locationRules({ required: false }),
    );
    const skipped = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m4fe01-loc-skip') },
      body: { activityId: optionalId, title: '联调打卡', text: '跳过位置仍可提交' },
    });
    assert(okEnvelope(skipped.json), `optional skip: ${JSON.stringify(skipped.json)}`);

    const withLoc = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m4fe01-loc-opt') },
      body: { activityId: optionalId, title: '联调打卡', text: '带可选位置',
        location: sampleLocation(),
      },
    });
    assert(okEnvelope(withLoc.json), `optional with location: ${JSON.stringify(withLoc.json)}`);

    const loc = await api(`/checkins/${withLoc.json.data.id}/location`, {
      token: owner.accessToken,
    });
    assert(okEnvelope(loc.json), `get location: ${JSON.stringify(loc.json)}`);
    assert(
      typeof loc.json.data.latitude === 'number' && typeof loc.json.data.longitude === 'number',
      `owner should see precise coords: ${JSON.stringify(loc.json)}`,
    );
    r.pass('optional-location', `${skipped.json.data.id}+${withLoc.json.data.id}`);
  } catch (error) {
    r.fail('optional-location', error.message);
  }

  try {
    const requiredId = await createPublished(
      owner.accessToken,
      'M4FE01强制位置',
      locationRules({ required: true }),
    );
    const missing = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m4fe01-loc-miss') },
      body: { activityId: requiredId, title: '联调打卡', text: '缺位置应失败' },
    });
    assert(
      missing.status >= 400 && !okEnvelope(missing.json),
      `required location missing: ${JSON.stringify(missing.json)}`,
    );

    const ok = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m4fe01-loc-req') },
      body: { activityId: requiredId, title: '联调打卡', text: '强制位置打卡',
        location: sampleLocation(),
      },
    });
    assert(okEnvelope(ok.json), `required location ok: ${JSON.stringify(ok.json)}`);
    r.pass('required-location', `${missing.json.code || missing.status}+${ok.json.data.id}`);
  } catch (error) {
    r.fail('required-location', error.message);
  }

  process.exit(r.print('M4-FE-01') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
