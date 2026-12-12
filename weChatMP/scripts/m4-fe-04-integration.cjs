/**
 * M4-FE-04 签到场次 / 一键 / 动态码 / 进度本机接口联调。
 * 对齐 services/signin.ts 与 backend/docs/signin-contract.md、signin-progress-contract.md。
 * 用法：node scripts/m4-fe-04-integration.cjs
 *
 * WebSocket 推送与真机扫码属手工/M4-QA；本脚本覆盖 HTTP 主路径。
 */
const {
  api,
  assert,
  login,
  uid,
  idem,
  createReporter,
  ensureHealth,
  okEnvelope,
  signinRules,
  isoIn,
} = require('./lib/m2-integration-common.cjs');

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M4-FE-04') ? 0 : 1);
  }

  let owner;
  let member;
  let member2;
  let outsider;
  try {
    owner = await login(uid('m4fe04-owner'));
    member = await login(uid('m4fe04-mem'));
    member2 = await login(uid('m4fe04-mem2'));
    outsider = await login(uid('m4fe04-out'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M4-FE-04') ? 0 : 1);
  }

  let activityId = '';
  let sessionId = '';

  try {
    const act = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m4fe04-act') },
      body: {
        type: 'SIGNIN',
        title: 'M4FE04签到活动',
        joinPolicy: 'DIRECT',
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-2),
        endAt: isoIn(48),
        rules: signinRules(),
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

    const invite = await api('/invites', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m4fe04-inv') },
      body: { targetType: 'ACTIVITY', targetId: activityId, maxUses: 10 },
    });
    assert(okEnvelope(invite.json) || invite.status === 201, `invite: ${JSON.stringify(invite.json)}`);
    const code = invite.json.data.code;
    for (const user of [member, member2]) {
      const joined = await api('/invites/join', {
        method: 'POST',
        token: user.accessToken,
        body: { code },
      });
      assert(
        okEnvelope(joined.json) || joined.status === 200 || joined.status === 409,
        `join: ${JSON.stringify(joined.json)}`,
      );
    }
    r.pass('activity-ready', activityId);
  } catch (error) {
    r.fail('activity-ready', error.message);
    process.exit(r.print('M4-FE-04') ? 0 : 1);
  }

  try {
    const createKey = idem('m4fe04-sess');
    const body = {
      title: '第一节签到',
      startsAt: isoIn(-0.1),
      endsAt: isoIn(2),
    };
    const created = await api(`/activities/${activityId}/checkin-sessions`, {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': createKey },
      body,
    });
    assert(okEnvelope(created.json), `session: ${JSON.stringify(created.json)}`);
    sessionId = created.json.data.id;
    assert(created.json.data.status === 'OPEN', `status=${created.json.data.status}`);

    const replay = await api(`/activities/${activityId}/checkin-sessions`, {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': createKey },
      body,
    });
    assert(okEnvelope(replay.json), `session idempotent: ${JSON.stringify(replay.json)}`);
    assert(replay.json.data.id === sessionId, 'session id mismatch');

    const forbidden = await api(`/activities/${activityId}/checkin-sessions`, {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m4fe04-sess-bad') },
      body,
    });
    assert(
      forbidden.status === 403 ||
        forbidden.status === 404 ||
        forbidden.json.code === 'FORBIDDEN' ||
        forbidden.json.code === 'RESOURCE_NOT_FOUND',
      `non-owner create: ${JSON.stringify(forbidden.json)}`,
    );
    r.pass('create-session', sessionId);
  } catch (error) {
    r.fail('create-session', error.message);
    process.exit(r.print('M4-FE-04') ? 0 : 1);
  }

  try {
    const key = idem('m4fe04-tap');
    const signed = await api(`/checkin-sessions/${sessionId}/signin`, {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': key },
    });
    assert(okEnvelope(signed.json), `one-tap: ${JSON.stringify(signed.json)}`);
    assert(signed.json.data.source === 'ONE_TAP', `source=${signed.json.data.source}`);
    const replay = await api(`/checkin-sessions/${sessionId}/signin`, {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': key },
    });
    assert(okEnvelope(replay.json), `one-tap replay: ${JSON.stringify(replay.json)}`);
    assert(replay.json.data.id === signed.json.data.id, 'one-tap idempotent id');
    r.pass('one-tap-signin', signed.json.data.id);
  } catch (error) {
    r.fail('one-tap-signin', error.message);
  }

  let qrToken = '';
  let qrScene = '';
  try {
    const qr = await api(`/checkin-sessions/${sessionId}/qr-token`, {
      method: 'POST',
      token: owner.accessToken,
    });
    assert(okEnvelope(qr.json), `qr-token: ${JSON.stringify(qr.json)}`);
    qrToken = qr.json.data.token;
    qrScene = qr.json.data.scene;
    assert(qrToken && qr.json.data.expiresAt, 'token+expiresAt');
    assert(qr.json.data.qrContent && String(qr.json.data.qrContent).startsWith('easyhe.signin.v1:'), 'qrContent');
    assert(Number(qr.json.data.rotationSeconds) > 0, 'rotationSeconds');
    // miniCode 可能因微信配置失败而缺省；FE 可降级 Canvas
    r.pass(
      'qr-token',
      `scene=${qrScene} mini=${Boolean(qr.json.data.miniCodeAssetPath)}`,
    );
  } catch (error) {
    r.fail('qr-token', error.message);
  }

  try {
    if (!qrToken) throw new Error('no qr token');
    const scanKey = idem('m4fe04-scan');
    const scanned = await api('/checkin-sessions/scan', {
      method: 'POST',
      token: member2.accessToken,
      headers: {
        'Idempotency-Key': scanKey,
        'X-Device-Id': `dev_${Date.now().toString(36)}_abcd`,
      },
      body: { token: qrToken },
    });
    assert(okEnvelope(scanned.json), `scan: ${JSON.stringify(scanned.json)}`);
    assert(scanned.json.data.source === 'QR', `source=${scanned.json.data.source}`);

    const consumed = await api('/checkin-sessions/scan', {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m4fe04-scan2') },
      body: qrScene ? { scene: qrScene } : { token: qrToken },
    });
    assert(
      consumed.status === 409 &&
        (consumed.json.code === 'SIGNIN_TOKEN_CONSUMED' || consumed.json.code === 'CONFLICT'),
      `already signed scan: ${JSON.stringify(consumed.json)}`,
    );

    const outsiderScan = await api('/checkin-sessions/scan', {
      method: 'POST',
      token: outsider.accessToken,
      headers: { 'Idempotency-Key': idem('m4fe04-scan-out') },
      body: { token: qrToken },
    });
    assert(
      outsiderScan.status === 404 || outsiderScan.json.code === 'RESOURCE_NOT_FOUND',
      `outsider scan: ${JSON.stringify(outsiderScan.json)}`,
    );
    r.pass('scan-paths', `qr=${scanned.json.data.id}`);
  } catch (error) {
    r.fail('scan-paths', error.message);
  }

  try {
    const progress = await api(`/checkin-sessions/${sessionId}/progress`, {
      token: owner.accessToken,
    });
    assert(okEnvelope(progress.json), `progress: ${JSON.stringify(progress.json)}`);
    const p = progress.json.data;
    assert(p.signed >= 2, `signed=${p.signed}`);
    assert(p.expected >= p.signed, `expected=${p.expected}`);
    assert(typeof p.completionRate === 'number', 'completionRate');

    const memberProgress = await api(`/checkin-sessions/${sessionId}/progress`, {
      token: member.accessToken,
    });
    assert(
      memberProgress.status === 404 || memberProgress.json.code === 'RESOURCE_NOT_FOUND',
      `member progress denied: ${JSON.stringify(memberProgress.json)}`,
    );

    const members = await api(
      `/checkin-sessions/${sessionId}/members?page=1&pageSize=20&status=SIGNED`,
      { token: owner.accessToken },
    );
    assert(okEnvelope(members.json), `members: ${JSON.stringify(members.json)}`);
    assert(members.json.data.total >= 2, `signed members=${members.json.data.total}`);
    const leak = JSON.stringify(members.json.data);
    assert(!/openid|phone|token/i.test(leak), 'members leak sensitive');
    r.pass('progress-members', `signed=${p.signed}/${p.expected} rate=${p.completionRate}`);
  } catch (error) {
    r.fail('progress-members', error.message);
  }

  try {
    const closed = await api(`/checkin-sessions/${sessionId}/close`, {
      method: 'POST',
      token: owner.accessToken,
    });
    assert(okEnvelope(closed.json), `close: ${JSON.stringify(closed.json)}`);
    assert(closed.json.data.status === 'CLOSED', 'closed status');
    const again = await api(`/checkin-sessions/${sessionId}/close`, {
      method: 'POST',
      token: owner.accessToken,
    });
    assert(okEnvelope(again.json), `close idempotent: ${JSON.stringify(again.json)}`);

    const afterClose = await api(`/checkin-sessions/${sessionId}/signin`, {
      method: 'POST',
      token: member2.accessToken,
      headers: { 'Idempotency-Key': idem('m4fe04-after') },
    });
    // member2 already signed via QR — may be idempotent success or conflict if closed rejects new
    // Use outsider-like: create fresh user? member already signed. Owner cannot one-tap as non-path.
    // Re-issue: try scan after close should CONFLICT
    const qr2 = await api(`/checkin-sessions/${sessionId}/qr-token`, {
      method: 'POST',
      token: owner.accessToken,
    });
    assert(
      qr2.status === 409 || qr2.json.code === 'CONFLICT' || !okEnvelope(qr2.json),
      `qr after close should fail: ${JSON.stringify(qr2.json)}`,
    );
    r.pass('close-session', `afterCloseTap=${afterClose.status} qr=${qr2.status}`);
  } catch (error) {
    r.fail('close-session', error.message);
  }

  r.softFail('websocket-progress', 'WS /api/v1/ws/signin 真机/长连接未在本脚本断言；HTTP progress 已覆盖');

  process.exit(r.print('M4-FE-04') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
