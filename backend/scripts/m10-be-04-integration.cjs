const withCheckinTitle = require('./_inject-checkin-title.cjs');
/**
 * M10-BE-04 个人周／月阅读统计与全站榜本机 HTTP 联调。
 * 用法：node scripts/m10-be-04-integration.cjs
 * 前置：API + Worker 已启动，Postgres/Redis 健康，local: 登录可用。
 * 环境：EASYHE_API（默认 http://127.0.0.1:3000/api/v1）
 */
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const BASE = process.env.EASYHE_API || 'http://127.0.0.1:3000/api/v1';

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function api(pathname, { method = 'GET', token, body, headers = {} } = {}) {
  let lastError;
  const payload = withCheckinTitle(pathname, method, body);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const response = await fetch(`${BASE}${pathname}`, {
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

function toMonthPeriod(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function toIsoWeekPeriod(date = new Date()) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function checkinRules() {
  return {
    frequencyType: 'DAILY',
    dailySubmissionLimit: 3,
    allowViewOthers: false,
    contentRule: {
      text: { enabled: true, required: false, maxLength: 5000 },
      image: { enabled: false, required: false, maxCount: 9 },
      file: { enabled: false, required: false, maxCount: 5 },
      minimumContentTypes: 1,
    },
  };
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

function rebuildPersonal(userId) {
  const result = spawnSync(
    process.execPath,
    [
      '--require',
      'ts-node/register/transpile-only',
      path.join(__dirname, '..', 'apps', 'worker', 'rebuild-personal-reading-stats.ts'),
      '--user-id',
      userId,
    ],
    {
      cwd: path.join(__dirname, '..'),
      encoding: 'utf8',
      env: process.env,
    },
  );
  if (result.status !== 0) {
    throw new Error(
      `rebuild failed: ${result.stderr || result.stdout || `exit ${result.status}`}`,
    );
  }
  return (result.stdout || '').trim();
}

async function waitReading(token, period, pred, label, { timeoutMs = 20000 } = {}) {
  const started = Date.now();
  let last;
  while (Date.now() - started < timeoutMs) {
    last = await api(`/statistics/reading?period=${encodeURIComponent(period)}`, { token });
    if (last.status === 200 && ok(last.json) && pred(last.json.data)) return last.json.data;
    await sleep(500);
  }
  return { timedOut: true, last };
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

async function main() {
  const results = [];
  const pass = (name, detail) => results.push({ name, ok: true, detail });
  const fail = (name, detail) => results.push({ name, ok: false, detail });
  const week = toIsoWeekPeriod();
  const month = toMonthPeriod();

  try {
    const health = await fetch(`${BASE}/health/ready`);
    assert(health.ok, `health ${health.status}`);
    pass('health-ready', await health.text());
  } catch (error) {
    fail('health-ready', error.message);
    process.exit(print(results) ? 0 : 1);
  }

  let alice;
  let bob;
  try {
    alice = await login(uid('m10be04-a'));
    bob = await login(uid('m10be04-b'));
    pass('local-login', `alice=${alice.user.id} bob=${bob.user.id}`);
  } catch (error) {
    fail('local-login', error.message);
    process.exit(print(results) ? 0 : 1);
  }

  let personalActivityId = '';
  let groupId = '';
  let groupActivityId = '';
  let aliceCheckinId = '';

  try {
    const personal = await api('/activities', {
      method: 'POST',
      token: alice.accessToken,
      headers: { 'Idempotency-Key': idem('m10be04-pa') },
      body: {
        type: 'CHECKIN',
        title: 'M10BE04个人打卡',
        timezone: 'Asia/Shanghai',
        startAt: new Date(Date.now() - 86400000).toISOString(),
        rules: checkinRules(),
      },
    });
    assert(
      personal.status === 201 && ok(personal.json),
      `personal act ${personal.status} ${JSON.stringify(personal.json)}`,
    );
    personalActivityId = personal.json.data.id;
    const pubPersonal = await api(`/activities/${personalActivityId}/publish`, {
      method: 'POST',
      token: alice.accessToken,
      body: {},
    });
    assert(
      pubPersonal.status === 200 && ok(pubPersonal.json),
      `publish personal ${JSON.stringify(pubPersonal.json)}`,
    );

    const group = await api('/groups', {
      method: 'POST',
      token: alice.accessToken,
      headers: { 'Idempotency-Key': idem('m10be04-g') },
      body: {
        name: 'M10BE04全站圈',
        visibility: 'DISCOVERABLE',
        joinPolicy: 'DIRECT',
        showMemberList: true,
      },
    });
    assert(
      group.status === 201 && ok(group.json),
      `group ${group.status} ${JSON.stringify(group.json)}`,
    );
    groupId = group.json.data.id;

    const joinBob = await api(`/groups/${groupId}/applications`, {
      method: 'POST',
      token: bob.accessToken,
      body: {},
    });
    assert(
      ok(joinBob.json) || joinBob.status === 200 || joinBob.status === 201,
      `bob join ${JSON.stringify(joinBob.json)}`,
    );

    const groupAct = await api('/activities', {
      method: 'POST',
      token: alice.accessToken,
      headers: { 'Idempotency-Key': idem('m10be04-ga') },
      body: {
        type: 'CHECKIN',
        title: 'M10BE04圈子打卡',
        groupId,
        joinPolicy: 'DIRECT',
        timezone: 'Asia/Shanghai',
        startAt: new Date(Date.now() - 86400000).toISOString(),
        rules: checkinRules(),
      },
    });
    assert(
      groupAct.status === 201 && ok(groupAct.json),
      `group act ${groupAct.status} ${JSON.stringify(groupAct.json)}`,
    );
    groupActivityId = groupAct.json.data.id;
    const pubGroup = await api(`/activities/${groupActivityId}/publish`, {
      method: 'POST',
      token: alice.accessToken,
      body: {},
    });
    assert(
      pubGroup.status === 200 && ok(pubGroup.json),
      `publish group ${JSON.stringify(pubGroup.json)}`,
    );

    const invite = await api('/invites', {
      method: 'POST',
      token: alice.accessToken,
      body: { targetType: 'ACTIVITY', targetId: groupActivityId, maxUses: 10 },
    });
    assert(
      invite.status === 201 && ok(invite.json),
      `invite ${invite.status} ${JSON.stringify(invite.json)}`,
    );
    const joinAct = await api('/invites/join', {
      method: 'POST',
      token: bob.accessToken,
      body: { code: invite.json.data.code },
    });
    assert(
      joinAct.status === 200 && ok(joinAct.json),
      `bob join activity ${JSON.stringify(joinAct.json)}`,
    );
    pass('seed-activities', `personal=${personalActivityId} group=${groupActivityId}`);
  } catch (error) {
    fail('seed-activities', error.message);
    process.exit(print(results) ? 0 : 1);
  }

  try {
    const personalCk = await api('/checkins', {
      method: 'POST',
      token: alice.accessToken,
      headers: { 'Idempotency-Key': idem('m10be04-cka') },
      body: { activityId: personalActivityId, title: '联调打卡', text: '个人打卡' },
    });
    assert(
      (personalCk.status === 200 || personalCk.status === 201) && ok(personalCk.json),
      `personal checkin ${JSON.stringify(personalCk.json)}`,
    );
    aliceCheckinId = personalCk.json.data.id;

    const groupCk = await api('/checkins', {
      method: 'POST',
      token: alice.accessToken,
      headers: { 'Idempotency-Key': idem('m10be04-ckg') },
      body: { activityId: groupActivityId, title: '联调打卡', text: '同日圈子打卡' },
    });
    assert(
      (groupCk.status === 200 || groupCk.status === 201) && ok(groupCk.json),
      `group checkin ${JSON.stringify(groupCk.json)}`,
    );

    const bobCk = await api('/checkins', {
      method: 'POST',
      token: bob.accessToken,
      headers: { 'Idempotency-Key': idem('m10be04-ckb') },
      body: { activityId: groupActivityId, title: '联调打卡', text: 'bob打卡' },
    });
    assert(
      (bobCk.status === 200 || bobCk.status === 201) && ok(bobCk.json),
      `bob checkin ${JSON.stringify(bobCk.json)}`,
    );
    pass(
      'seed-checkins',
      `alicePersonal=${aliceCheckinId} aliceGroup=${groupCk.json.data.id} bob=${bobCk.json.data.id}`,
    );
  } catch (error) {
    fail('seed-checkins', error.message);
    process.exit(print(results) ? 0 : 1);
  }

  let aliceWeek;
  try {
    const waited = await waitReading(
      alice.accessToken,
      week,
      (data) => data.completedDays >= 1,
      'alice-week',
    );
    if (waited.timedOut) {
      const out = rebuildPersonal(alice.user.id);
      rebuildPersonal(bob.user.id);
      const after = await api(`/statistics/reading?period=${encodeURIComponent(week)}`, {
        token: alice.accessToken,
      });
      assert(after.status === 200 && ok(after.json), `after rebuild ${JSON.stringify(after.json)}`);
      assert(after.json.data.completedDays >= 1, `rebuild completedDays=${after.json.data.completedDays}`);
      aliceWeek = after.json.data;
      pass('projection-via-rebuild', `${out}; week.completedDays=${aliceWeek.completedDays}`);
    } else {
      aliceWeek = waited;
      pass('projection-via-worker', `week.completedDays=${aliceWeek.completedDays}`);
    }
  } catch (error) {
    fail('projection', error.message);
    process.exit(print(results) ? 0 : 1);
  }

  try {
    assert(aliceWeek.periodType === 'WEEK', `periodType=${aliceWeek.periodType}`);
    assert(aliceWeek.period === week, `period=${aliceWeek.period}`);
    assert(aliceWeek.metricVersion === 1, `metricVersion=${aliceWeek.metricVersion}`);
    // 同日个人+圈子 CHECKIN 跨活动去重 → 1 完成日
    assert(
      aliceWeek.completedDays === 1,
      `cross-activity dedupe expected 1 got ${aliceWeek.completedDays}`,
    );
    assert(
      aliceWeek.leaderboardCompletedDays === 1,
      `leaderboardCompletedDays=${aliceWeek.leaderboardCompletedDays}`,
    );
    assert(typeof aliceWeek.recordingDurationMs === 'string', 'duration must be string');
    pass(
      'personal-week-dedupe',
      `completed=${aliceWeek.completedDays} lb=${aliceWeek.leaderboardCompletedDays}`,
    );

    const monthStat = await api(`/statistics/reading?period=${encodeURIComponent(month)}`, {
      token: alice.accessToken,
    });
    assert(monthStat.status === 200 && ok(monthStat.json), `month ${JSON.stringify(monthStat.json)}`);
    assert(monthStat.json.data.periodType === 'MONTH', 'month periodType');
    assert(monthStat.json.data.completedDays === 1, `month days=${monthStat.json.data.completedDays}`);
    pass('personal-month', `completed=${monthStat.json.data.completedDays}`);
  } catch (error) {
    fail('personal-reading', error.message);
  }

  try {
    const anon = await api(`/statistics/reading?period=${encodeURIComponent(month)}`);
    assert(
      anon.status === 401 || anon.json.code === 'SESSION_INVALID',
      `anon reading: ${JSON.stringify(anon.json)}`,
    );
    const withUserId = await api(
      `/statistics/reading?period=${encodeURIComponent(month)}&userId=${bob.user.id}`,
      { token: alice.accessToken },
    );
    assert(
      withUserId.status === 400 || withUserId.json.code === 'VALIDATION_FAILED',
      `userId param: ${JSON.stringify(withUserId.json)}`,
    );
    const badPeriod = await api('/statistics/reading?period=2026-W54', {
      token: alice.accessToken,
    });
    assert(
      badPeriod.status === 400 || badPeriod.json.code === 'VALIDATION_FAILED',
      `bad period: ${JSON.stringify(badPeriod.json)}`,
    );
    pass('personal-auth-validation', 'anon/userId/bad-period rejected');
  } catch (error) {
    fail('personal-auth-validation', error.message);
  }

  try {
    const before = await api('/leaderboards/global/participation', {
      token: alice.accessToken,
    });
    assert(before.status === 200 && ok(before.json), `participation get ${JSON.stringify(before.json)}`);
    assert(before.json.data.enabled === false, `default enabled=${before.json.data.enabled}`);
    pass('participation-default-off', 'enabled=false');

    const boardBefore = await api(
      `/leaderboards/global?metric=WEEKLY_CHECKIN&period=${encodeURIComponent(week)}&page=1&pageSize=20`,
      { token: alice.accessToken },
    );
    assert(
      boardBefore.status === 200 && ok(boardBefore.json),
      `board before ${JSON.stringify(boardBefore.json)}`,
    );
    assert(boardBefore.json.data.scope === 'GLOBAL', 'scope GLOBAL');
    assert(
      !boardBefore.json.data.items.some((row) => row.userId === alice.user.id),
      'opted-out user must not appear',
    );
    pass('global-hidden-when-opted-out', `total=${boardBefore.json.data.total}`);
  } catch (error) {
    fail('participation-default', error.message);
  }

  try {
    const optIn = await api('/leaderboards/global/participation', {
      method: 'PUT',
      token: alice.accessToken,
      body: { enabled: true },
    });
    assert(optIn.status === 200 && ok(optIn.json) && optIn.json.data.enabled === true, `opt-in ${JSON.stringify(optIn.json)}`);

    const again = await api('/leaderboards/global/participation', {
      method: 'PUT',
      token: alice.accessToken,
      body: { enabled: true },
    });
    assert(again.status === 200 && again.json.data.enabled === true, `idempotent opt-in ${JSON.stringify(again.json)}`);

    const board = await api(
      `/leaderboards/global?metric=WEEKLY_CHECKIN&period=${encodeURIComponent(week)}&page=1&pageSize=20`,
      { token: bob.accessToken },
    );
    assert(board.status === 200 && ok(board.json), `board after ${JSON.stringify(board.json)}`);
    const me = board.json.data.items.find((row) => row.userId === alice.user.id);
    assert(me, 'alice missing after opt-in');
    assert(me.value === 1, `alice value=${me.value}`);
    assert(typeof me.rank === 'number' && me.rank >= 1, `rank=${me.rank}`);
    assert(typeof me.tied === 'boolean', 'tied required');
    assert(me.nickname === null || typeof me.nickname === 'string', `nickname=${me.nickname}`);
    assert(me.avatarUrl === null || typeof me.avatarUrl === 'string', `avatarUrl=${me.avatarUrl}`);
    assert(!Object.prototype.hasOwnProperty.call(me, 'phone') && me.secondaryValue === null, 'minimal fields');
    pass('global-opt-in-visible', `rank=${me.rank} value=${me.value} total=${board.json.data.total}`);

    const monthBoard = await api(
      `/leaderboards/global?metric=MONTHLY_CHECKIN&period=${encodeURIComponent(month)}`,
      { token: alice.accessToken },
    );
    assert(monthBoard.status === 200 && ok(monthBoard.json), `month board ${JSON.stringify(monthBoard.json)}`);
    assert(
      monthBoard.json.data.items.some((row) => row.userId === alice.user.id),
      'alice on monthly board',
    );
    pass('global-monthly-checkin', `total=${monthBoard.json.data.total}`);
  } catch (error) {
    fail('global-opt-in', error.message);
  }

  try {
    const optOut = await api('/leaderboards/global/participation', {
      method: 'PUT',
      token: alice.accessToken,
      body: { enabled: false },
    });
    assert(optOut.status === 200 && optOut.json.data.enabled === false, `opt-out ${JSON.stringify(optOut.json)}`);
    const board = await api(
      `/leaderboards/global?metric=WEEKLY_CHECKIN&period=${encodeURIComponent(week)}`,
      { token: bob.accessToken },
    );
    assert(board.status === 200 && ok(board.json), `board after out ${JSON.stringify(board.json)}`);
    assert(
      !board.json.data.items.some((row) => row.userId === alice.user.id),
      'alice still on board after opt-out',
    );
    pass('global-opt-out-immediate', `total=${board.json.data.total}`);
  } catch (error) {
    fail('global-opt-out', error.message);
  }

  try {
    await api('/leaderboards/global/participation', {
      method: 'PUT',
      token: bob.accessToken,
      body: { enabled: true },
    });
    rebuildPersonal(bob.user.id);
    const board = await api(
      `/leaderboards/global?metric=WEEKLY_CHECKIN&period=${encodeURIComponent(week)}`,
      { token: alice.accessToken },
    );
    assert(board.status === 200 && ok(board.json), `bob board ${JSON.stringify(board.json)}`);
    // bob 未 opt-in 前 alice 已 opt-out；bob 单独上榜时应可见
    const bobRow = board.json.data.items.find((row) => row.userId === bob.user.id);
    assert(bobRow && bobRow.value === 1, `bob row=${JSON.stringify(bobRow)}`);
    pass('global-other-participant', `bob rank=${bobRow.rank}`);
  } catch (error) {
    fail('global-other-participant', error.message);
  }

  try {
    const voided = await api(`/checkins/${aliceCheckinId}/void`, {
      method: 'POST',
      token: alice.accessToken,
      headers: { 'Idempotency-Key': idem('m10be04-void') },
      body: { reason: 'M10BE04作废回落' },
    });
    assert(ok(voided.json), `void ${JSON.stringify(voided.json)}`);

    let afterVoid = await waitReading(
      alice.accessToken,
      week,
      (data) => data.completedDays === 1,
      'void-dedupe-still-one',
      { timeoutMs: 15000 },
    );
    if (afterVoid.timedOut) {
      rebuildPersonal(alice.user.id);
      const reread = await api(`/statistics/reading?period=${encodeURIComponent(week)}`, {
        token: alice.accessToken,
      });
      afterVoid = reread.json.data;
    }
    // 作废个人打卡后，同日圈子打卡仍保留 1 完成日
    assert(
      afterVoid.completedDays === 1,
      `after void personal, group day should remain: ${afterVoid.completedDays}`,
    );
    pass('void-personal-keeps-group-day', `completed=${afterVoid.completedDays}`);
  } catch (error) {
    fail('void-personal-keeps-group-day', error.message);
  }

  try {
    const anonBoard = await api(
      `/leaderboards/global?metric=WEEKLY_CHECKIN&period=${encodeURIComponent(week)}`,
    );
    assert(
      anonBoard.status === 401 || anonBoard.json.code === 'SESSION_INVALID',
      `anon board ${JSON.stringify(anonBoard.json)}`,
    );
    const badMetric = await api(
      `/leaderboards/global?metric=WEEKLY_CHECKIN&period=${encodeURIComponent(month)}`,
      { token: alice.accessToken },
    );
    assert(
      badMetric.status === 400 || badMetric.json.code === 'VALIDATION_FAILED',
      `week metric+month period: ${JSON.stringify(badMetric.json)}`,
    );
    const badBody = await api('/leaderboards/global/participation', {
      method: 'PUT',
      token: alice.accessToken,
      body: { enabled: 'yes' },
    });
    assert(
      badBody.status === 400 || badBody.json.code === 'VALIDATION_FAILED',
      `non-bool enabled: ${JSON.stringify(badBody.json)}`,
    );
    pass('global-auth-validation', 'anon/metric-period/bool rejected');
  } catch (error) {
    fail('global-auth-validation', error.message);
  }

  process.exit(print(results) ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
