const withCheckinTitle = require('./_inject-checkin-title.cjs');
/**
 * M5-BE-05 汇总本机接口联调。
 * 用法：node scripts/m5-be-05-integration.cjs
 * 前置：API 已启动，Postgres/Redis 健康，local: 登录可用。
 */
const BASE = process.env.EASYHE_API || 'http://127.0.0.1:3000/api/v1';

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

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

function print(results) {
  for (const row of results) {
    console.log(`${row.ok ? 'PASS' : 'FAIL'}  ${row.name}  ${row.detail || ''}`);
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  return failed === 0;
}

async function main() {
  const results = [];
  const pass = (name, detail) => results.push({ name, ok: true, detail });
  const fail = (name, detail) => results.push({ name, ok: false, detail });
  const today = shanghaiYmd(0);
  const from = shanghaiYmd(-2);
  const to = today;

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
    owner = await login(uid('m5be05-owner'));
    member = await login(uid('m5be05-member'));
    outsider = await login(uid('m5be05-out'));
    pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    fail('local-login', error.message);
    process.exit(print(results) ? 0 : 1);
  }

  let groupId = '';
  let activityId = '';
  try {
    const group = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m5be05-group') },
      body: {
        name: 'M5BE05汇总群',
        visibility: 'DISCOVERABLE',
        joinPolicy: 'APPROVAL',
        showMemberList: true,
      },
    });
    assert(group.status === 201, `group ${group.status} ${JSON.stringify(group.json)}`);
    groupId = group.json.data.id;

    const apply = await api(`/groups/${groupId}/applications`, {
      method: 'POST',
      token: member.accessToken,
    });
    assert(apply.status === 200, `apply ${apply.status}`);
    const approve = await api(`/groups/${groupId}/applications/${apply.json.data.id}/approve`, {
      method: 'POST',
      token: owner.accessToken,
    });
    assert(approve.status === 200, `approve ${approve.status}`);
    pass('seed-group', groupId);

    const startAt = new Date(Date.now() - 3 * 86400000).toISOString();
    const act = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m5be05-act') },
      body: {
        type: 'CHECKIN',
        title: 'M5BE05汇总活动',
        groupId,
        joinPolicy: 'DIRECT',
        startAt,
        rules: {
          frequencyType: 'DAILY',
          dailySubmissionLimit: 3,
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
    assert(act.status === 201, `activity ${act.status} ${JSON.stringify(act.json)}`);
    activityId = act.json.data.id;
    const publish = await api(`/activities/${activityId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
    });
    assert(publish.status === 200, `publish ${publish.status} ${JSON.stringify(publish.json)}`);
    pass('publish-activity', activityId);

    const invite = await api('/invites', {
      method: 'POST',
      token: owner.accessToken,
      body: { targetType: 'ACTIVITY', targetId: activityId, maxUses: 10 },
    });
    assert(invite.status === 201, `invite ${invite.status} ${JSON.stringify(invite.json)}`);
    const join = await api('/invites/join', {
      method: 'POST',
      token: member.accessToken,
      body: { code: invite.json.data.code },
    });
    assert(join.status === 200, `join activity ${join.status} ${JSON.stringify(join.json)}`);
    assert(
      join.json.data.status === 'ACTIVE' || join.json.data.status === 'JOINED',
      `join status=${join.json.data.status} (need DIRECT activity join)`,
    );
    pass('member-join-activity', join.json.data.status || 'ok');
  } catch (error) {
    fail('setup', error.message);
    process.exit(print(results) ? 0 : 1);
  }

  try {
    const ownerCheckin = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m5be05-chk-o') },
      body: { activityId, title: '联调打卡', text: '发起人打卡' },
    });
    assert(
      ownerCheckin.status === 200 || ownerCheckin.status === 201,
      `owner checkin ${ownerCheckin.status} ${JSON.stringify(ownerCheckin.json)}`,
    );
    const memberCheckin = await api('/checkins', {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m5be05-chk-m') },
      body: { activityId, title: '联调打卡', text: '成员打卡' },
    });
    assert(
      memberCheckin.status === 200 || memberCheckin.status === 201,
      `member checkin ${memberCheckin.status} ${JSON.stringify(memberCheckin.json)}`,
    );
    pass(
      'seed-checkins',
      `owner=${ownerCheckin.json.data?.id} member=${memberCheckin.json.data?.id}`,
    );
  } catch (error) {
    fail('seed-checkins', error.message);
  }

  const q = `from=${from}&to=${to}&page=1&pageSize=20`;
  try {
    const overview = await api(`/activities/${activityId}/summaries/overview?${q}`, {
      token: owner.accessToken,
    });
    assert(overview.status === 200 && ok(overview.json), `overview ${overview.status}`);
    const ov = overview.json.data;
    assert(typeof ov.participantCount === 'number', 'participantCount');
    assert(typeof ov.completedDays === 'number', 'completedDays');
    assert(ov.completedDays >= 1, `completedDays=${ov.completedDays}`);
    pass(
      'overview',
      `participants=${ov.participantCount} required=${ov.requiredDays} completed=${ov.completedDays} submissions=${ov.submissionCount}`,
    );

    const byMember = await api(
      `/activities/${activityId}/summaries/by-member?${q}&sort=COMPLETED_DESC`,
      { token: owner.accessToken },
    );
    assert(byMember.status === 200 && ok(byMember.json), `by-member ${byMember.status}`);
    assert(Array.isArray(byMember.json.data.items), 'members items');
    assert(byMember.json.data.total >= 2, `member total ${byMember.json.data.total}`);
    const first = byMember.json.data.items[0] || {};
    assert(!Object.prototype.hasOwnProperty.call(first, 'phoneMasked'), 'default no phoneMasked');
    pass('by-member', `total=${byMember.json.data.total}`);

    const byDate = await api(`/activities/${activityId}/summaries/by-date?${q}`, {
      token: owner.accessToken,
    });
    assert(byDate.status === 200 && ok(byDate.json), `by-date ${byDate.status}`);
    assert(Array.isArray(byDate.json.data.items), 'date items');
    pass('by-date', `total=${byDate.json.data.total} first=${JSON.stringify(byDate.json.data.items[0] || {})}`);

    const byActivity = await api(`/groups/${groupId}/summaries/by-activity?${q}`, {
      token: owner.accessToken,
    });
    assert(byActivity.status === 200 && ok(byActivity.json), `by-activity ${byActivity.status}`);
    assert(
      (byActivity.json.data.items || []).some((item) => item.activityId === activityId),
      'activity missing in group summary',
    );
    pass('by-activity', `total=${byActivity.json.data.total}`);

    const text = await api(`/activities/${activityId}/summaries/text`, {
      method: 'POST',
      token: owner.accessToken,
      body: { date: today, maxNames: 1 },
    });
    assert(
      (text.status === 200 || text.status === 201) && ok(text.json),
      `text ${text.status} ${JSON.stringify(text.json)}`,
    );
    assert(typeof text.json.data.text === 'string', 'text missing');
    assert(typeof text.json.data.omittedCount === 'number', 'omittedCount');
    pass(
      'text-summary',
      `incomplete=${text.json.data.incompleteCount} omitted=${text.json.data.omittedCount}`,
    );
  } catch (error) {
    fail('summary-reads', error.message);
  }

  try {
    const forbidden = await api(`/activities/${activityId}/summaries/overview?${q}`, {
      token: outsider.accessToken,
    });
    assert(
      forbidden.status === 404 || forbidden.status === 403,
      `outsider overview expected 404/403 got ${forbidden.status}`,
    );
    pass('forbid-outsider-overview', forbidden.json.code);

    const memberForbidden = await api(`/activities/${activityId}/summaries/overview?${q}`, {
      token: member.accessToken,
    });
    assert(
      memberForbidden.status === 404 || memberForbidden.status === 403,
      `member overview expected 404/403 got ${memberForbidden.status}`,
    );
    pass('forbid-member-overview', memberForbidden.json.code);

    const badRange = await api(`/activities/${activityId}/summaries/overview?from=bad&to=${to}`, {
      token: owner.accessToken,
    });
    assert(badRange.status === 400, `bad range expected 400 got ${badRange.status}`);
    pass('validation-bad-range', badRange.json.code);

    const phone = await api(
      `/activities/${activityId}/summaries/by-member?${q}&includeMaskedPhone=true`,
      { token: owner.accessToken },
    );
    // 群活动发起人未必有脱敏手机号权限；允许 200（无字段）或 403。
    assert(
      phone.status === 200 || phone.status === 403,
      `masked phone unexpected ${phone.status} ${JSON.stringify(phone.json)}`,
    );
    pass('include-masked-phone', `${phone.status}:${phone.json.code || 'OK'}`);
  } catch (error) {
    fail('auth-validation', error.message);
  }

  try {
    const presetName = `联调成员预设-${Date.now().toString(16)}`;
    const presetBody = {
      scopeType: 'ACTIVITY',
      scopeId: activityId,
      name: presetName,
      dimension: 'MEMBER',
      fields: ['NICKNAME', 'COMPLETED_DAYS', 'SUBMISSION_COUNT'],
      filters: { from, to },
      sort: 'COMPLETED_DESC',
    };
    const saved = await api('/summary-presets', {
      method: 'POST',
      token: owner.accessToken,
      body: presetBody,
    });
    assert(
      (saved.status === 200 || saved.status === 201) && ok(saved.json),
      `preset save ${saved.status} ${JSON.stringify(saved.json)}`,
    );
    const presetId = saved.json.data.id;
    pass('preset-save', presetId);

    const replay = await api('/summary-presets', {
      method: 'POST',
      token: owner.accessToken,
      body: presetBody,
    });
    assert(
      (replay.status === 200 || replay.status === 201) && ok(replay.json) && replay.json.data.id === presetId,
      `preset idempotent ${replay.status} ${JSON.stringify(replay.json)}`,
    );
    pass('preset-idempotent', replay.json.data.id);

    const conflict = await api('/summary-presets', {
      method: 'POST',
      token: owner.accessToken,
      body: {
        ...presetBody,
        fields: ['NICKNAME', 'COMPLETION_RATE'],
      },
    });
    assert(conflict.status === 409, `preset conflict expected 409 got ${conflict.status}`);
    pass('preset-conflict', conflict.json.code);

    const list = await api(
      `/summary-presets?scopeType=ACTIVITY&scopeId=${activityId}&page=1&pageSize=20`,
      { token: owner.accessToken },
    );
    assert(list.status === 200 && ok(list.json), `preset list ${list.status}`);
    assert(
      (list.json.data.items || []).some((item) => item.id === presetId),
      'preset missing in list',
    );
    pass('preset-list', `total=${list.json.data.total}`);
  } catch (error) {
    fail('presets', error.message);
  }

  process.exit(print(results) ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
