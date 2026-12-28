/**
 * M10-FE-02 个人阅读统计与全站用户榜本机联调。
 * 对齐 services/personal-reading.ts 与 backend/docs/personal-statistics-contract.md / M10-PM-02。
 * 用法：node scripts/m10-fe-02-integration.cjs
 */
const path = require('path');
const { spawnSync } = require('child_process');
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
} = require('./lib/m2-integration-common.cjs');

const BACKEND_ROOT = path.resolve(__dirname, '..', '..', 'backend');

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

function rebuildPersonal(userId) {
  const script = path.join(
    BACKEND_ROOT,
    'apps',
    'worker',
    'rebuild-personal-reading-stats.ts',
  );
  const result = spawnSync(
    process.execPath,
    ['--require', 'ts-node/register/transpile-only', script, '--user-id', userId],
    {
      cwd: BACKEND_ROOT,
      encoding: 'utf8',
      timeout: 120000,
      env: process.env,
    },
  );
  if (result.error) {
    throw new Error(`rebuild spawn error: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(
      `rebuild failed status=${result.status} stderr=${result.stderr || ''} stdout=${result.stdout || ''}`,
    );
  }
  return (result.stdout || '').trim();
}

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M10-FE-02') ? 0 : 1);
  }

  let owner;
  let viewer;
  try {
    owner = await login(uid('m10fe02-owner'));
    viewer = await login(uid('m10fe02-viewer'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M10-FE-02') ? 0 : 1);
  }

  const week = toIsoWeekPeriod();
  const month = toMonthPeriod();
  let activityId = '';
  let groupId = '';

  try {
    const personal = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m10fe02-personal') },
      body: {
        type: 'CHECKIN',
        title: 'M10FE02个人打卡',
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        rules: { ...checkinRules(), dailySubmissionLimit: 2 },
      },
    });
    assert(okEnvelope(personal.json), `personal act: ${JSON.stringify(personal.json)}`);
    activityId = personal.json.data.id;
    const published = await api(`/activities/${activityId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    assert(okEnvelope(published.json), `publish personal: ${JSON.stringify(published.json)}`);

    const group = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m10fe02-g') },
      body: {
        name: 'M10FE02全站圈',
        visibility: 'DISCOVERABLE',
        joinPolicy: 'DIRECT',
        showMemberList: true,
      },
    });
    assert(okEnvelope(group.json), `group: ${JSON.stringify(group.json)}`);
    groupId = group.json.data.id;

    const groupAct = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m10fe02-group-act') },
      body: {
        type: 'CHECKIN',
        title: 'M10FE02圈子打卡',
        groupId,
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        rules: { ...checkinRules(), dailySubmissionLimit: 2 },
      },
    });
    assert(okEnvelope(groupAct.json), `group act: ${JSON.stringify(groupAct.json)}`);
    const groupActId = groupAct.json.data.id;
    const publishedGroup = await api(`/activities/${groupActId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    assert(okEnvelope(publishedGroup.json), `publish group: ${JSON.stringify(publishedGroup.json)}`);

    const ck1 = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m10fe02-ck1') },
      body: { activityId, title: '联调打卡', text: '个人完成日' },
    });
    assert(okEnvelope(ck1.json), `ck1: ${JSON.stringify(ck1.json)}`);
    const ck2 = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m10fe02-ck2') },
      body: { activityId: groupActId, title: '联调打卡', text: '同日圈子完成日' },
    });
    assert(okEnvelope(ck2.json), `ck2: ${JSON.stringify(ck2.json)}`);
    r.pass('seed-cross-activity', `${ck1.json.data.id}+${ck2.json.data.id}`);
  } catch (error) {
    r.fail('seed-cross-activity', error.message);
    process.exit(r.print('M10-FE-02') ? 0 : 1);
  }

  try {
    const out = rebuildPersonal(owner.user.id);
    r.pass('rebuild-personal', out || 'ok');
  } catch (error) {
    r.fail('rebuild-personal', error.message);
    process.exit(r.print('M10-FE-02') ? 0 : 1);
  }

  try {
    const weekStat = await api(`/statistics/reading?period=${encodeURIComponent(week)}`, {
      token: owner.accessToken,
    });
    assert(weekStat.status === 200 && okEnvelope(weekStat.json), `week stat: ${JSON.stringify(weekStat.json)}`);
    const data = weekStat.json.data;
    assert(data.periodType === 'WEEK', `periodType=${data.periodType}`);
    assert(data.period === week, `period=${data.period}`);
    assert(typeof data.metricVersion === 'number', 'metricVersion');
    // 同日个人+圈子两活动仍计 1 完成日
    assert(data.completedDays === 1, `completedDays expected 1 got ${data.completedDays}`);
    assert(
      data.leaderboardCompletedDays === 1,
      `leaderboardCompletedDays expected 1 got ${data.leaderboardCompletedDays}`,
    );
    assert(typeof data.recordingDurationMs === 'string', 'duration must be string');
    r.pass('reading-week', `completedDays=${data.completedDays} version=${data.metricVersion}`);

    const monthStat = await api(`/statistics/reading?period=${encodeURIComponent(month)}`, {
      token: owner.accessToken,
    });
    assert(monthStat.status === 200 && okEnvelope(monthStat.json), `month stat: ${JSON.stringify(monthStat.json)}`);
    assert(monthStat.json.data.periodType === 'MONTH', 'month periodType');
    assert(monthStat.json.data.completedDays === 1, `month days=${monthStat.json.data.completedDays}`);
    r.pass('reading-month', `completedDays=${monthStat.json.data.completedDays}`);
  } catch (error) {
    r.fail('reading-stats', error.message);
  }

  try {
    const denied = await api(`/statistics/reading?period=${encodeURIComponent(month)}&userId=${viewer.user.id}`, {
      token: owner.accessToken,
    });
    assert(
      denied.status === 400 ||
        denied.status === 403 ||
        denied.json.code === 'VALIDATION_FAILED' ||
        denied.json.code === 'FORBIDDEN',
      `foreign userId: ${JSON.stringify(denied.json)}`,
    );
    const bad = await api('/statistics/reading?period=2026-W54', { token: owner.accessToken });
    assert(
      bad.status === 400 || bad.json.code === 'VALIDATION_FAILED',
      `bad period: ${JSON.stringify(bad.json)}`,
    );
    r.pass('reading-guards', denied.json.code || String(denied.status));
  } catch (error) {
    r.fail('reading-guards', error.message);
  }

  try {
    const part = await api('/leaderboards/global/participation', { token: owner.accessToken });
    assert(part.status === 200 && okEnvelope(part.json), `participation: ${JSON.stringify(part.json)}`);
    assert(part.json.data.enabled === false, `default enabled=${part.json.data.enabled}`);
    r.pass('participation-default-off', 'enabled=false');
  } catch (error) {
    r.fail('participation-default-off', error.message);
  }

  try {
    const board = await api(
      `/leaderboards/global?metric=WEEKLY_CHECKIN&period=${encodeURIComponent(week)}&page=1&pageSize=20`,
      { token: viewer.accessToken },
    );
    assert(board.status === 200 && okEnvelope(board.json), `board: ${JSON.stringify(board.json)}`);
    assert(board.json.data.scope === 'GLOBAL', `scope=${board.json.data.scope}`);
    assert(
      !(board.json.data.items || []).some((row) => row.userId === owner.user.id),
      'opted-out owner must not appear',
    );
    r.pass('global-hidden-when-opted-out', `total=${board.json.data.total}`);
  } catch (error) {
    r.fail('global-hidden-when-opted-out', error.message);
  }

  try {
    const optIn = await api('/leaderboards/global/participation', {
      method: 'PUT',
      token: owner.accessToken,
      body: { enabled: true },
    });
    assert(optIn.status === 200 && okEnvelope(optIn.json), `optIn: ${JSON.stringify(optIn.json)}`);
    assert(optIn.json.data.enabled === true, 'opt-in enabled');

    const board = await api(
      `/leaderboards/global?metric=WEEKLY_CHECKIN&period=${encodeURIComponent(week)}&page=1&pageSize=20`,
      { token: viewer.accessToken },
    );
    assert(board.status === 200 && okEnvelope(board.json), `board after: ${JSON.stringify(board.json)}`);
    assert(board.json.data.scope === 'GLOBAL', 'scope GLOBAL');
    assert(board.json.data.metric === 'WEEKLY_CHECKIN', 'metric');
    assert(board.json.data.periodType === 'WEEK', 'periodType');
    const me = (board.json.data.items || []).find((row) => row.userId === owner.user.id);
    assert(me, 'owner missing after opt-in');
    assert(me.value === 1, `value expected 1 got ${me.value}`);
    assert(typeof me.rank === 'number' && me.rank >= 1, `rank=${me.rank}`);
    assert(typeof me.tied === 'boolean', 'tied');
    assert(!('phone' in me) && !('mobile' in me), 'must not leak phone');
    r.pass('global-visible-after-opt-in', `rank=${me.rank} value=${me.value}`);
  } catch (error) {
    r.fail('global-visible-after-opt-in', error.message);
  }

  try {
    const monthBoard = await api(
      `/leaderboards/global?metric=MONTHLY_CHECKIN&period=${encodeURIComponent(month)}&page=1&pageSize=20`,
      { token: owner.accessToken },
    );
    assert(monthBoard.status === 200 && okEnvelope(monthBoard.json), `month board: ${JSON.stringify(monthBoard.json)}`);
    assert(monthBoard.json.data.scope === 'GLOBAL', 'month scope');
    const me = (monthBoard.json.data.items || []).find((row) => row.userId === owner.user.id);
    assert(me && me.value === 1, `month value=${me?.value}`);
    r.pass('global-month-board', `value=${me.value}`);
  } catch (error) {
    r.fail('global-month-board', error.message);
  }

  try {
    const bookBoard = await api(
      `/leaderboards/global?metric=BOOK_COUNT&period=${encodeURIComponent(week)}&page=1&pageSize=20`,
      { token: owner.accessToken },
    );
    assert(bookBoard.status === 200 && okEnvelope(bookBoard.json), `book: ${JSON.stringify(bookBoard.json)}`);
    assert(bookBoard.json.data.metric === 'BOOK_COUNT', 'BOOK_COUNT metric');
    assert(bookBoard.json.data.scope === 'GLOBAL', 'BOOK_COUNT scope');
    r.pass('global-book-metric', `total=${bookBoard.json.data.total}`);
  } catch (error) {
    r.fail('global-book-metric', error.message);
  }

  try {
    const optOut = await api('/leaderboards/global/participation', {
      method: 'PUT',
      token: owner.accessToken,
      body: { enabled: false },
    });
    assert(optOut.status === 200 && okEnvelope(optOut.json), `optOut: ${JSON.stringify(optOut.json)}`);
    assert(optOut.json.data.enabled === false, 'opt-out enabled');
    const board = await api(
      `/leaderboards/global?metric=WEEKLY_CHECKIN&period=${encodeURIComponent(week)}&page=1&pageSize=20`,
      { token: viewer.accessToken },
    );
    assert(okEnvelope(board.json), `after opt-out: ${JSON.stringify(board.json)}`);
    assert(
      !(board.json.data.items || []).some((row) => row.userId === owner.user.id),
      'opt-out must hide immediately',
    );
    r.pass('global-hidden-after-opt-out', 'immediate');
  } catch (error) {
    r.fail('global-hidden-after-opt-out', error.message);
  }

  try {
    const badMetric = await api(
      `/leaderboards/global?metric=UNKNOWN&period=${encodeURIComponent(month)}`,
      { token: owner.accessToken },
    );
    assert(
      badMetric.status === 400 || badMetric.json.code === 'VALIDATION_FAILED',
      `bad metric: ${JSON.stringify(badMetric.json)}`,
    );
    const badBody = await api('/leaderboards/global/participation', {
      method: 'PUT',
      token: owner.accessToken,
      body: { enabled: 'true' },
    });
    assert(
      badBody.status === 400 || badBody.json.code === 'VALIDATION_FAILED',
      `bad body: ${JSON.stringify(badBody.json)}`,
    );
    r.pass('global-validation', badMetric.json.code || String(badMetric.status));
  } catch (error) {
    r.fail('global-validation', error.message);
  }

  process.exit(r.print('M10-FE-02') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
