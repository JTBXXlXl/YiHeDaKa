const withCheckinTitle = require('./_inject-checkin-title.cjs');
/**
 * M10-QA-02：全站榜、个人统计、圈榜跨作用域对账（本机 HTTP）。
 * 用法：node scripts/m10-qa-02-integration.cjs
 * 前置：API + Worker 已启动，Postgres/Redis 健康，local: 登录可用。
 */
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const BASE = process.env.EASYHE_API || 'http://127.0.0.1:3000/api/v1';

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

function uid(prefix) {
  return `${prefix}-${Date.now().toString(16)}${Math.random().toString(16).slice(2, 6)}`;
}

function idem(prefix) {
  return `${prefix}-${Date.now().toString(16)}abcdef12`;
}

function isoIn(hoursFromNow) {
  return new Date(Date.now() + hoursFromNow * 3600 * 1000).toISOString();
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

function createReporter() {
  const results = [];
  return {
    pass(name, detail) {
      results.push({ name, ok: true, soft: false, detail });
    },
    fail(name, detail) {
      results.push({ name, ok: false, soft: false, detail });
    },
    softFail(name, detail) {
      results.push({ name, ok: false, soft: true, detail });
    },
    print(title) {
      if (title) console.log(`\n=== ${title} ===`);
      for (const item of results) {
        const tag = item.ok ? 'PASS' : item.soft ? 'SOFT' : 'FAIL';
        console.log(`${tag}  ${item.name}  ${item.detail || ''}`);
      }
      const hardFailed = results.filter((item) => !item.ok && !item.soft).length;
      const soft = results.filter((item) => item.soft).length;
      console.log(
        `\n${results.length - hardFailed - soft}/${results.length} passed` +
          (soft ? ` (${soft} soft/deferred)` : ''),
      );
      return hardFailed === 0;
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

async function waitPersonal(token, period, predicate, label) {
  let last;
  for (let i = 0; i < 40; i += 1) {
    const res = await api(`/statistics/reading?period=${encodeURIComponent(period)}`, { token });
    if (res.status === 200 && ok(res.json) && predicate(res.json.data)) return res.json.data;
    last = res;
    await sleep(500);
  }
  throw new Error(`${label}: ${JSON.stringify(last?.json || last)}`);
}

function rebuildPersonal(userId, checkOnly = false) {
  const args = [
    '--require',
    'ts-node/register/transpile-only',
    path.join(__dirname, '../apps/worker/rebuild-personal-reading-stats.ts'),
    '--user-id',
    userId,
  ];
  if (checkOnly) args.push('--check-only');
  const result = spawnSync(process.execPath, args, {
    cwd: path.join(__dirname, '..'),
    encoding: 'utf8',
    env: process.env,
  });
  if (result.status !== 0) {
    throw new Error(`rebuild personal failed: ${result.stderr || result.stdout}`);
  }
  return (result.stdout || '').trim();
}

function rebuildPersonalCheckOnly(userId) {
  return rebuildPersonal(userId, true);
}

async function main() {
  const r = createReporter();
  const week = toIsoWeekPeriod();
  const month = toMonthPeriod();

  try {
    const health = await fetch(`${BASE}/health/ready`);
    assert(health.ok, `health ${health.status}`);
    r.pass('health-ready', await health.text());
  } catch (error) {
    r.fail('health-ready', error.message);
    process.exit(r.print('M10-QA-02') ? 0 : 1);
  }

  let owner;
  let member;
  let outsider;
  try {
    owner = await login(uid('m10qa02-owner'));
    member = await login(uid('m10qa02-member'));
    outsider = await login(uid('m10qa02-out'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M10-QA-02') ? 0 : 1);
  }

  let groupId = '';
  let groupActivityId = '';
  let personalActivityId = '';
  let groupCheckinId = '';
  let personalCheckinId = '';

  try {
    const group = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m10qa02-g') },
      body: {
        name: 'M10QA02跨作用域圈',
        visibility: 'DISCOVERABLE',
        joinPolicy: 'DIRECT',
        showMemberList: true,
      },
    });
    assert(ok(group.json), `group ${JSON.stringify(group.json)}`);
    groupId = group.json.data.id;
    const join = await api(`/groups/${groupId}/applications`, {
      method: 'POST',
      token: member.accessToken,
      body: {},
    });
    assert(ok(join.json) || join.status === 200 || join.status === 201, `join ${JSON.stringify(join.json)}`);

    const groupAct = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m10qa02-gact') },
      body: {
        type: 'CHECKIN',
        title: 'M10QA02圈子打卡',
        groupId,
        joinPolicy: 'DIRECT',
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-72),
        rules: checkinRules(),
      },
    });
    assert(ok(groupAct.json), `groupAct ${JSON.stringify(groupAct.json)}`);
    groupActivityId = groupAct.json.data.id;
    assert(
      ok(
        (
          await api(`/activities/${groupActivityId}/publish`, {
            method: 'POST',
            token: owner.accessToken,
            body: {},
          })
        ).json,
      ),
      'publish group',
    );

    const invite = await api('/invites', {
      method: 'POST',
      token: owner.accessToken,
      body: { targetType: 'ACTIVITY', targetId: groupActivityId, maxUses: 5 },
    });
    assert(ok(invite.json), `invite ${JSON.stringify(invite.json)}`);
    const joined = await api('/invites/join', {
      method: 'POST',
      token: member.accessToken,
      body: { code: invite.json.data.code },
    });
    assert(ok(joined.json), `activity join ${JSON.stringify(joined.json)}`);
    assert(
      joined.json.data.status === 'ACTIVE' || joined.json.data.status === 'JOINED',
      `activity join status=${joined.json.data.status}`,
    );

    const personalAct = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m10qa02-pact') },
      body: {
        type: 'CHECKIN',
        title: 'M10QA02个人打卡',
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-72),
        rules: checkinRules(),
      },
    });
    assert(ok(personalAct.json), `personalAct ${JSON.stringify(personalAct.json)}`);
    personalActivityId = personalAct.json.data.id;
    assert(
      ok(
        (
          await api(`/activities/${personalActivityId}/publish`, {
            method: 'POST',
            token: owner.accessToken,
            body: {},
          })
        ).json,
      ),
      'publish personal',
    );

    const gck = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m10qa02-gck') },
      body: { activityId: groupActivityId, title: '联调打卡', text: '圈内今日' },
    });
    assert(ok(gck.json), `group checkin ${JSON.stringify(gck.json)}`);
    groupCheckinId = gck.json.data.id;

    const pck = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m10qa02-pck') },
      body: { activityId: personalActivityId, title: '联调打卡', text: '个人今日同日' },
    });
    assert(ok(pck.json), `personal checkin ${JSON.stringify(pck.json)}`);
    personalCheckinId = pck.json.data.id;

    const mck = await api('/checkins', {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m10qa02-mck') },
      body: { activityId: groupActivityId, title: '联调打卡', text: '成员圈内' },
    });
    assert(ok(mck.json), `member checkin ${JSON.stringify(mck.json)}`);

    r.pass(
      'seed-dual-scope',
      `group=${groupId} gAct=${groupActivityId} pAct=${personalActivityId}`,
    );
  } catch (error) {
    r.fail('seed-dual-scope', error.message);
    process.exit(r.print('M10-QA-02') ? 0 : 1);
  }

  try {
    let personal = await waitPersonal(
      owner.accessToken,
      week,
      (data) => data.completedDays >= 1,
      'wait personal after same-day dual checkin',
    ).catch(async (error) => {
      rebuildPersonal(owner.user.id);
      return waitPersonal(
        owner.accessToken,
        week,
        (data) => data.completedDays >= 1,
        `after rebuild: ${error.message}`,
      );
    });
    assert(personal.completedDays === 1, `same-day dedup expected 1 got ${personal.completedDays}`);
    assert(
      personal.leaderboardCompletedDays === 1,
      `lb days expected 1 got ${personal.leaderboardCompletedDays}`,
    );
    r.pass(
      'personal-same-day-dedup',
      `completed=${personal.completedDays} lb=${personal.leaderboardCompletedDays}`,
    );
  } catch (error) {
    r.fail('personal-same-day-dedup', error.message);
  }

  try {
    const board = await api(
      `/groups/${groupId}/leaderboards?metric=WEEKLY_CHECKIN&period=${encodeURIComponent(week)}&page=1&pageSize=20`,
      { token: owner.accessToken },
    );
    assert(ok(board.json), `group week ${JSON.stringify(board.json)}`);
    const ownerRow = board.json.data.items.find((row) => row.userId === owner.user.id);
    const memberRow = board.json.data.items.find((row) => row.userId === member.user.id);
    assert(ownerRow && ownerRow.value === 1, `group owner value=${ownerRow?.value}`);
    assert(memberRow && memberRow.value === 1, `group member value=${memberRow?.value}`);
    assert(!('scope' in board.json.data) || board.json.data.scope !== 'GLOBAL', 'group must not claim GLOBAL');
    r.pass('group-week-scope', `owner=1 member=1 total=${board.json.data.total}`);
  } catch (error) {
    r.fail('group-week-scope', error.message);
  }

  try {
    const before = await api(
      `/leaderboards/global?metric=WEEKLY_CHECKIN&period=${encodeURIComponent(week)}&page=1&pageSize=50`,
      { token: owner.accessToken },
    );
    assert(ok(before.json), `global before ${JSON.stringify(before.json)}`);
    assert(before.json.data.scope === 'GLOBAL', `scope=${before.json.data.scope}`);
    assert(
      !before.json.data.items.some((row) => row.userId === owner.user.id),
      'default opt-out must hide owner',
    );
    r.pass('global-default-opt-out', `total=${before.json.data.total}`);
  } catch (error) {
    r.fail('global-default-opt-out', error.message);
  }

  try {
    const enable = await api('/leaderboards/global/participation', {
      method: 'PUT',
      token: owner.accessToken,
      body: { enabled: true },
    });
    assert(ok(enable.json) && enable.json.data.enabled === true, `opt-in ${JSON.stringify(enable.json)}`);
    rebuildPersonal(owner.user.id);
    const personal = await api(`/statistics/reading?period=${encodeURIComponent(week)}`, {
      token: owner.accessToken,
    });
    assert(ok(personal.json), `personal ${JSON.stringify(personal.json)}`);
    const personalLb = personal.json.data.leaderboardCompletedDays;
    assert(personalLb === 1, `expected lb=1 got ${personalLb}`);

    let ownerRow;
    for (let i = 0; i < 20; i += 1) {
      const board = await api(
        `/leaderboards/global?metric=WEEKLY_CHECKIN&period=${encodeURIComponent(week)}&page=1&pageSize=50`,
        { token: owner.accessToken },
      );
      assert(ok(board.json), `global after opt-in ${JSON.stringify(board.json)}`);
      ownerRow = board.json.data.items.find((row) => row.userId === owner.user.id);
      if (ownerRow) {
        assert(board.json.data.scope === 'GLOBAL', 'scope GLOBAL');
        assert(ownerRow.value === personalLb, `global=${ownerRow.value} personal.lb=${personalLb}`);
        assert(
          !Object.prototype.hasOwnProperty.call(ownerRow, 'phone') &&
            !Object.prototype.hasOwnProperty.call(ownerRow, 'phoneMasked'),
          'global must not expose phone',
        );
        break;
      }
      await sleep(300);
    }
    assert(ownerRow, 'owner missing on global after opt-in');

    const groupBoard = await api(
      `/groups/${groupId}/leaderboards?metric=WEEKLY_CHECKIN&period=${encodeURIComponent(week)}`,
      { token: owner.accessToken },
    );
    const groupValue = groupBoard.json.data.items.find((row) => row.userId === owner.user.id)?.value;
    assert(groupValue === 1, `group still 1 got ${groupValue}`);
    // 全站榜读取个人投影，不合并圈榜；本步先确认数值对齐个人 lb。
    r.pass(
      'global-matches-personal-lb',
      `global=${ownerRow.value} personal.lb=${personalLb} group=${groupValue}`,
    );
  } catch (error) {
    r.fail('global-matches-personal-lb', error.message);
  }

  try {
    const monthBoard = await api(
      `/leaderboards/global?metric=MONTHLY_CHECKIN&period=${encodeURIComponent(month)}&page=1&pageSize=20`,
      { token: owner.accessToken },
    );
    assert(ok(monthBoard.json), `global month ${JSON.stringify(monthBoard.json)}`);
    const me = monthBoard.json.data.items.find((row) => row.userId === owner.user.id);
    assert(me && me.value >= 1, `month global value=${me?.value}`);
    r.pass('global-month-board', `value=${me.value}`);
  } catch (error) {
    r.fail('global-month-board', error.message);
  }

  try {
    const denied = await api(
      `/groups/${groupId}/leaderboards?metric=WEEKLY_CHECKIN&period=${encodeURIComponent(week)}`,
      { token: outsider.accessToken },
    );
    assert(
      denied.status === 403 ||
        denied.status === 404 ||
        denied.json.code === 'FORBIDDEN' ||
        denied.json.code === 'RESOURCE_NOT_FOUND',
      `outsider group ${JSON.stringify(denied.json)}`,
    );
    const globalOk = await api(
      `/leaderboards/global?metric=WEEKLY_CHECKIN&period=${encodeURIComponent(week)}&page=1&pageSize=20`,
      { token: outsider.accessToken },
    );
    assert(ok(globalOk.json), `outsider may view global ${JSON.stringify(globalOk.json)}`);
    const anon = await api(
      `/leaderboards/global?metric=WEEKLY_CHECKIN&period=${encodeURIComponent(week)}`,
    );
    assert(anon.status === 401 || anon.json.code === 'SESSION_INVALID', `anon ${JSON.stringify(anon.json)}`);
    const foreign = await api(`/statistics/reading?period=${encodeURIComponent(week)}&userId=${member.user.id}`, {
      token: owner.accessToken,
    });
    assert(
      foreign.status === 400 || foreign.status === 403 || foreign.status === 404,
      `foreign userId must reject got ${foreign.status}`,
    );
    r.pass('authz-matrix', `groupDenied=${denied.json.code || denied.status}`);
  } catch (error) {
    r.fail('authz-matrix', error.message);
  }

  try {
    const before = await api(`/statistics/reading?period=${encodeURIComponent(week)}`, {
      token: owner.accessToken,
    });
    const disable = await api('/leaderboards/global/participation', {
      method: 'PUT',
      token: owner.accessToken,
      body: { enabled: false },
    });
    assert(ok(disable.json) && disable.json.data.enabled === false, `opt-out ${JSON.stringify(disable.json)}`);
    const board = await api(
      `/leaderboards/global?metric=WEEKLY_CHECKIN&period=${encodeURIComponent(week)}&page=1&pageSize=50`,
      { token: owner.accessToken },
    );
    assert(ok(board.json), `global after opt-out ${JSON.stringify(board.json)}`);
    assert(
      !board.json.data.items.some((row) => row.userId === owner.user.id),
      'opt-out must remove immediately',
    );
    const after = await api(`/statistics/reading?period=${encodeURIComponent(week)}`, {
      token: owner.accessToken,
    });
    assert(ok(after.json), `personal after opt-out ${JSON.stringify(after.json)}`);
    assert(
      after.json.data.completedDays === before.json.data.completedDays &&
        after.json.data.leaderboardCompletedDays === before.json.data.leaderboardCompletedDays,
      'opt-out must not mutate personal stats',
    );
    r.pass('opt-out-keeps-personal', `completed=${after.json.data.completedDays}`);
  } catch (error) {
    r.fail('opt-out-keeps-personal', error.message);
  }

  try {
    await api('/leaderboards/global/participation', {
      method: 'PUT',
      token: owner.accessToken,
      body: { enabled: true },
    });
    const voided = await api(`/checkins/${groupCheckinId}/void`, {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m10qa02-void') },
      body: { reason: '作废圈内同日，保留个人活动同日' },
    });
    assert(ok(voided.json), `void ${JSON.stringify(voided.json)}`);
    rebuildPersonal(owner.user.id);

    const personal = await waitPersonal(
      owner.accessToken,
      week,
      (data) => data.completedDays === 1 && data.leaderboardCompletedDays === 1,
      'wait after void group (personal same-day remains)',
    );
    assert(personal.completedDays === 1, `after void completed=${personal.completedDays}`);
    assert(personal.leaderboardCompletedDays === 1, `after void lb=${personal.leaderboardCompletedDays}`);

    const groupBoard = await api(
      `/groups/${groupId}/leaderboards?metric=WEEKLY_CHECKIN&period=${encodeURIComponent(week)}`,
      { token: owner.accessToken },
    );
    assert(ok(groupBoard.json), `group after void ${JSON.stringify(groupBoard.json)}`);
    assert(
      !groupBoard.json.data.items.some((row) => row.userId === owner.user.id),
      'voided group day must drop owner from group board',
    );

    const globalBoard = await api(
      `/leaderboards/global?metric=WEEKLY_CHECKIN&period=${encodeURIComponent(week)}&page=1&pageSize=50`,
      { token: owner.accessToken },
    );
    assert(ok(globalBoard.json), `global after void ${JSON.stringify(globalBoard.json)}`);
    const me = globalBoard.json.data.items.find((row) => row.userId === owner.user.id);
    assert(me && me.value === 1, `global should keep personal day, got ${me?.value}`);
    // 圈榜无 owner、个人/全站仍为 1：证明三作用域未串表。
    r.pass(
      'void-group-falls-personal-global-remain',
      `groupAbsent personal=${personal.completedDays} global=${me.value}`,
    );
  } catch (error) {
    r.fail('void-group-falls-personal-global-remain', error.message);
  }

  try {
    const voidPersonal = await api(`/checkins/${personalCheckinId}/void`, {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m10qa02-void-p') },
      body: { reason: '个人同日作废后应全回落' },
    });
    assert(ok(voidPersonal.json), `void personal ${JSON.stringify(voidPersonal.json)}`);
    rebuildPersonal(owner.user.id);
    const personal = await api(`/statistics/reading?period=${encodeURIComponent(week)}`, {
      token: owner.accessToken,
    });
    assert(ok(personal.json), `personal ${JSON.stringify(personal.json)}`);
    assert(personal.json.data.completedDays === 0, `expected 0 got ${personal.json.data.completedDays}`);
    assert(
      personal.json.data.leaderboardCompletedDays === 0,
      `expected lb 0 got ${personal.json.data.leaderboardCompletedDays}`,
    );
    const globalBoard = await api(
      `/leaderboards/global?metric=WEEKLY_CHECKIN&period=${encodeURIComponent(week)}&page=1&pageSize=50`,
      { token: owner.accessToken },
    );
    assert(ok(globalBoard.json), `global ${JSON.stringify(globalBoard.json)}`);
    assert(
      !globalBoard.json.data.items.some((row) => row.userId === owner.user.id),
      'zero lb days must remove from global',
    );

    // 仅圈内再打卡：个人投影应计入圈子 CHECKIN，圈榜恢复。
    const again = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m10qa02-gck2') },
      body: { activityId: groupActivityId, title: '联调打卡', text: '仅圈内重打证明个人含圈' },
    });
    assert(ok(again.json), `re-checkin ${JSON.stringify(again.json)}`);
    rebuildPersonal(owner.user.id);
    const afterGroupOnly = await waitPersonal(
      owner.accessToken,
      week,
      (data) => data.completedDays === 1,
      'personal must include group-only day',
    );
    const groupBoard = await api(
      `/groups/${groupId}/leaderboards?metric=WEEKLY_CHECKIN&period=${encodeURIComponent(week)}`,
      { token: owner.accessToken },
    );
    assert(ok(groupBoard.json), `group re ${JSON.stringify(groupBoard.json)}`);
    const ownerGroup = groupBoard.json.data.items.find((row) => row.userId === owner.user.id);
    assert(ownerGroup && ownerGroup.value === 1, `group owner=${ownerGroup?.value}`);
    const globalAgain = await api(
      `/leaderboards/global?metric=WEEKLY_CHECKIN&period=${encodeURIComponent(week)}&page=1&pageSize=50`,
      { token: owner.accessToken },
    );
    const globalMe = globalAgain.json.data.items.find((row) => row.userId === owner.user.id);
    assert(globalMe && globalMe.value === 1, `global after group-only=${globalMe?.value}`);
    r.pass(
      'personal-includes-group-only-day',
      `personal=${afterGroupOnly.completedDays} group=1 global=1`,
    );
  } catch (error) {
    r.fail('personal-includes-group-only-day', error.message);
  }

  try {
    const out = rebuildPersonalCheckOnly(owner.user.id);
    assert(/drift=0/.test(out) || /repaired=0/.test(out), `unexpected check-only: ${out}`);
    r.pass('personal-rebuild-check-only', out);
  } catch (error) {
    r.fail('personal-rebuild-check-only', error.message);
  }

  // M10-FE-02 页面尚未交付；本卡只做后端跨作用域对账，前端真机记 SOFT。
  r.softFail('m10-fe-02-pages', '个人统计/全站榜小程序页未交付；后端契约联调不代替 FE 真机');
  r.softFail('device-uat', '真机周月切换与作用域标签目视未做');

  process.exit(r.print('M10-QA-02') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
