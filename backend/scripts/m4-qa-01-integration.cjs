/**
 * M4-QA-01 本机 HTTP 核心链路联调（打卡生命周期 / 历史 / 一键签到进度 / 补卡）。
 * 用法：node scripts/m4-qa-01-integration.cjs
 * 前置：API(+Worker) 已启动，Postgres/Redis 健康，local: 登录可用。
 */
const BASE = process.env.EASYHE_API || 'http://127.0.0.1:3000/api/v1';

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

const withCheckinTitle = require('./_inject-checkin-title.cjs');

async function api(path, { method = 'GET', token, body, headers = {} } = {}) {
  let lastError;
  const payload = withCheckinTitle(path, method, body);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const response = await fetch(`${BASE}${path}`, {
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

function shanghaiYmd(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const get = (type) => parts.find((p) => p.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function print(results) {
  for (const row of results) {
    const tag = row.ok ? 'PASS' : row.soft ? 'SOFT' : 'FAIL';
    console.log(`${tag}  ${row.name}  ${row.detail || ''}`);
  }
  const hard = results.filter((r) => !r.ok && !r.soft).length;
  const soft = results.filter((r) => r.soft).length;
  console.log(
    `\n${results.length - hard - soft}/${results.length} passed` +
      (soft ? ` (${soft} soft/deferred)` : ''),
  );
  return hard === 0;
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

async function main() {
  const results = [];
  const pass = (name, detail) => results.push({ name, ok: true, detail });
  const fail = (name, detail) => results.push({ name, ok: false, soft: false, detail });
  const soft = (name, detail) => results.push({ name, ok: false, soft: true, detail });
  const today = shanghaiYmd(0);
  const yesterday = shanghaiYmd(-1);

  try {
    const health = await fetch(`${BASE}/health/ready`);
    assert(health.ok, `health ${health.status}`);
    pass('health-ready', await health.text());
  } catch (error) {
    fail('health-ready', error.message);
    process.exit(print(results) ? 0 : 1);
  }

  let owner;
  let member;
  let outsider;
  try {
    owner = await login(uid('m4qa-owner'));
    member = await login(uid('m4qa-member'));
    outsider = await login(uid('m4qa-out'));
    pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    fail('local-login', error.message);
    process.exit(print(results) ? 0 : 1);
  }

  let checkinActivityId = '';
  let signinActivityId = '';
  let submissionId = '';
  let targetDate = today;

  // --- CHECKIN 活动：提交 / 幂等 / 编辑 / 删恢 / 历史 ---
  try {
    const startAt = new Date(Date.now() - 5 * 86400000).toISOString();
    const act = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m4qa-checkin') },
      body: {
        type: 'CHECKIN',
        title: 'M4QA打卡活动',
        joinPolicy: 'DIRECT',
        startAt,
        rules: {
          frequencyType: 'DAILY',
          dailySubmissionLimit: 5,
          contentRule: {
            text: { enabled: true, required: false, maxLength: 5000 },
            image: { enabled: false },
            file: { enabled: false },
            minimumContentTypes: 1,
          },
          allowViewOthers: false,
        },
      },
    });
    assert(act.status === 201, `checkin activity ${act.status} ${JSON.stringify(act.json)}`);
    checkinActivityId = act.json.data.id;
    const publish = await api(`/activities/${checkinActivityId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
    });
    assert(publish.status === 200, `publish checkin ${publish.status}`);
    pass('publish-checkin', checkinActivityId);

    const invite = await api('/invites', {
      method: 'POST',
      token: owner.accessToken,
      body: { targetType: 'ACTIVITY', targetId: checkinActivityId, maxUses: 10 },
    });
    assert(invite.status === 201, `invite ${invite.status}`);
    const join = await api('/invites/join', {
      method: 'POST',
      token: member.accessToken,
      body: { code: invite.json.data.code },
    });
    assert(join.status === 200, `join ${join.status}`);
    pass('member-join-checkin', join.json.data.status || 'ok');

    const key = idem('m4qa-submit');
    const body = { activityId: checkinActivityId, title: '联调打卡', text: 'M4QA首提' };
    const created = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': key },
      body,
    });
    assert(
      (created.status === 200 || created.status === 201) && ok(created.json),
      `create ${created.status} ${JSON.stringify(created.json)}`,
    );
    submissionId = created.json.data.id;
    targetDate = created.json.data.targetDate || today;
    pass('checkin-create', submissionId);

    const replay = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': key },
      body,
    });
    assert(
      (replay.status === 200 || replay.status === 201) && ok(replay.json),
      `idem ${replay.status}`,
    );
    assert(replay.json.data.id === submissionId, 'idempotent id mismatch');
    pass('checkin-idempotent', submissionId);

    const edit = await api(`/checkins/${submissionId}/versions`, {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m4qa-edit') },
      body: { title: '联调打卡', text: 'M4QA编辑后' },
    });
    assert(
      (edit.status === 200 || edit.status === 201) && ok(edit.json),
      `edit ${edit.status} ${JSON.stringify(edit.json)}`,
    );
    pass('checkin-edit', edit.json.data?.versionId || edit.json.data?.status || 'ok');

    const del = await api(`/checkins/${submissionId}`, {
      method: 'DELETE',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m4qa-del') },
    });
    assert(del.status === 200 && ok(del.json), `delete ${del.status} ${JSON.stringify(del.json)}`);
    pass('checkin-delete', del.json.data?.status || 'DELETED');

    const restore = await api(`/checkins/${submissionId}/restore`, {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m4qa-restore') },
    });
    assert(
      restore.status === 200 && ok(restore.json),
      `restore ${restore.status} ${JSON.stringify(restore.json)}`,
    );
    pass('checkin-restore', restore.json.data?.status || 'VALID');

    const days = await api(`/checkins/history/days?scope=OWN&page=1&pageSize=20`, {
      token: owner.accessToken,
    });
    assert(days.status === 200 && ok(days.json), `history days ${days.status}`);
    assert(Array.isArray(days.json.data.items), 'days items');
    pass('history-days', `totalish=${days.json.data.items.length}`);

    const day = await api(
      `/checkins/history/days/${encodeURIComponent(targetDate)}?scope=OWN&page=1&pageSize=20`,
      { token: owner.accessToken },
    );
    assert(day.status === 200 && ok(day.json), `history day ${day.status}`);
    assert(
      (day.json.data.items || []).some((item) => item.id === submissionId),
      'submission missing in day list',
    );
    pass('history-day', targetDate);

    const detail = await api(`/checkins/${submissionId}`, { token: owner.accessToken });
    assert(detail.status === 200 && ok(detail.json), `detail ${detail.status}`);
    const versions = await api(`/checkins/${submissionId}/versions`, {
      token: owner.accessToken,
    });
    assert(versions.status === 200 && ok(versions.json), `versions ${versions.status}`);
    pass(
      'history-detail-versions',
      `versions=${(versions.json.data.items || versions.json.data || []).length || 'ok'}`,
    );

    const outsiderDetail = await api(`/checkins/${submissionId}`, {
      token: outsider.accessToken,
    });
    assert(
      outsiderDetail.status === 404 || outsiderDetail.status === 403,
      `outsider detail expected 404/403 got ${outsiderDetail.status}`,
    );
    pass('forbid-outsider-detail', outsiderDetail.json.code || String(outsiderDetail.status));
  } catch (error) {
    fail('checkin-lifecycle', error.message);
  }

  // --- SIGNIN：场次 / 一键签到 / 进度轮询 ---
  let sessionId = '';
  try {
    const startAt = new Date(Date.now() - 3600_000).toISOString();
    const endAt = new Date(Date.now() + 6 * 3600_000).toISOString();
    const act = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m4qa-signin-act') },
      body: {
        type: 'SIGNIN',
        title: 'M4QA签到活动',
        joinPolicy: 'DIRECT',
        startAt,
        endAt,
        rules: {
          frequencyType: 'DAILY',
          dailySubmissionLimit: 1,
          contentRule: {
            text: { enabled: false },
            image: { enabled: false },
            file: { enabled: false },
            minimumContentTypes: 0,
          },
          allowViewOthers: false,
        },
      },
    });
    assert(act.status === 201, `signin activity ${act.status} ${JSON.stringify(act.json)}`);
    signinActivityId = act.json.data.id;
    const publish = await api(`/activities/${signinActivityId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
    });
    assert(publish.status === 200, `publish signin ${publish.status}`);

    const invite = await api('/invites', {
      method: 'POST',
      token: owner.accessToken,
      body: { targetType: 'ACTIVITY', targetId: signinActivityId, maxUses: 10 },
    });
    assert(invite.status === 201, `signin invite ${invite.status}`);
    const join = await api('/invites/join', {
      method: 'POST',
      token: member.accessToken,
      body: { code: invite.json.data.code },
    });
    assert(join.status === 200, `signin join ${join.status}`);

    const session = await api(`/activities/${signinActivityId}/checkin-sessions`, {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m4qa-session') },
      body: {
        title: 'M4QA场次',
        startsAt: new Date(Date.now() - 60_000).toISOString(),
        endsAt: new Date(Date.now() + 2 * 3600_000).toISOString(),
      },
    });
    assert(
      (session.status === 200 || session.status === 201) && ok(session.json),
      `session ${session.status} ${JSON.stringify(session.json)}`,
    );
    sessionId = session.json.data.id;
    pass('signin-session-create', sessionId);

    const oneTap = await api(`/checkin-sessions/${sessionId}/signin`, {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m4qa-onetap') },
    });
    assert(
      (oneTap.status === 200 || oneTap.status === 201) && ok(oneTap.json),
      `one-tap ${oneTap.status} ${JSON.stringify(oneTap.json)}`,
    );
    pass('signin-one-tap', oneTap.json.data.id);

    const oneTapAgain = await api(`/checkin-sessions/${sessionId}/signin`, {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m4qa-onetap-2') },
    });
    assert(
      oneTapAgain.status === 409 ||
        ((oneTapAgain.status === 200 || oneTapAgain.status === 201) &&
          oneTapAgain.json.data.id === oneTap.json.data.id),
      `duplicate signin ${oneTapAgain.status} ${JSON.stringify(oneTapAgain.json)}`,
    );
    pass('signin-duplicate-guard', String(oneTapAgain.status));

    const progress = await api(`/checkin-sessions/${sessionId}/progress`, {
      token: owner.accessToken,
    });
    assert(progress.status === 200 && ok(progress.json), `progress ${progress.status}`);
    const snap = progress.json.data;
    assert(typeof snap.signed === 'number', `signed missing: ${JSON.stringify(snap)}`);
    assert(snap.signed >= 1, `signed=${snap.signed}`);
    pass(
      'signin-progress-poll',
      `signed=${snap.signed} expected=${snap.expected} unsigned=${snap.unsigned} rate=${snap.completionRate}`,
    );

    const members = await api(`/checkin-sessions/${sessionId}/members?page=1&pageSize=20`, {
      token: owner.accessToken,
    });
    assert(members.status === 200 && ok(members.json), `members ${members.status}`);
    pass('signin-members', `total=${members.json.data.total ?? members.json.data.items?.length}`);

    soft(
      'signin-websocket',
      '本机未建立 WSS 订阅断言；HTTP 进度轮询已覆盖终态恢复（契约要求 5–10s 兜底）',
    );
  } catch (error) {
    fail('signin-flow', error.message);
  }

  // --- MAKEUP：规则 / 申请 / 审批 / 补交 ---
  try {
    assert(checkinActivityId, 'missing checkin activity for makeup');
    const ruleBody = {
      enabled: true,
      requestWindowDays: 14,
      monthlyQuota: 3,
      activityQuota: 10,
      requiresApproval: true,
      restoreStreak: false,
      countForLeaderboard: false,
    };
    const rule = await api(`/activities/${checkinActivityId}/makeup-rule`, {
      method: 'PUT',
      token: owner.accessToken,
      body: ruleBody,
    });
    assert(
      (rule.status === 200 || rule.status === 201) && ok(rule.json),
      `makeup rule ${rule.status} ${JSON.stringify(rule.json)}`,
    );
    pass('makeup-rule', 'enabled');

    const apply = await api(`/activities/${checkinActivityId}/makeup-requests`, {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m4qa-makeup') },
      body: { targetDate: yesterday, reason: 'M4QA漏打补卡' },
    });
    assert(
      (apply.status === 200 || apply.status === 201) && ok(apply.json),
      `makeup apply ${apply.status} ${JSON.stringify(apply.json)}`,
    );
    const requestId = apply.json.data.id;
    pass('makeup-request', requestId);

    const approve = await api(`/makeup-requests/${requestId}/approve`, {
      method: 'POST',
      token: owner.accessToken,
      body: { comment: '同意' },
    });
    assert(
      approve.status === 200 && ok(approve.json),
      `approve ${approve.status} ${JSON.stringify(approve.json)}`,
    );
    pass('makeup-approve', approve.json.data.status || 'APPROVED');

    const submit = await api(`/makeup-requests/${requestId}/submission`, {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m4qa-makeup-sub') },
      body: { title: '联调打卡', text: 'M4QA补交正文' },
    });
    assert(
      (submit.status === 200 || submit.status === 201) && ok(submit.json),
      `makeup submit ${submit.status} ${JSON.stringify(submit.json)}`,
    );
    assert(submit.json.data.targetDate === yesterday, 'targetDate rewritten');
    assert(submit.json.data.actualSubmittedAt, 'actualSubmittedAt missing');
    pass(
      'makeup-submission',
      `submission=${submit.json.data.submissionId} target=${submit.json.data.targetDate}`,
    );

    const outsiderApply = await api(`/activities/${checkinActivityId}/makeup-requests`, {
      method: 'POST',
      token: outsider.accessToken,
      headers: { 'Idempotency-Key': idem('m4qa-makeup-out') },
      body: { targetDate: yesterday, reason: '越权' },
    });
    assert(
      outsiderApply.status === 404 || outsiderApply.status === 403,
      `outsider makeup expected 404/403 got ${outsiderApply.status}`,
    );
    pass('forbid-outsider-makeup', outsiderApply.json.code || String(outsiderApply.status));
  } catch (error) {
    fail('makeup-flow', error.message);
  }

  soft(
    'device-edit-delete-void-ws',
    '真机编辑/删除/恢复/作废、补卡审批 UI、WSS 进度仍见 device-uat / m2-m5-device-partial-notes',
  );
  soft('m4-pm-formal', 'M4-PM-01/02 仓库内无独立冻结 md；BE 按设计方案默认口径实现');

  process.exit(print(results) ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
