/**
 * M5-FE-05 首页数据看板本机接口联调。
 * 对齐 services/home-dashboard.ts、pages/home 与
 * GET /statistics/calendar/month + GET /activities?status=PUBLISHED。
 * 用法：node scripts/m5-fe-05-integration.cjs
 * 前置：API 已启动，Postgres 健康，local: 登录可用。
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
  checkinRules,
  sleep,
} = require('./lib/m2-integration-common.cjs');

const MAX_TODAY_ACTIVITY_LOOKUPS = 20;

function shanghaiParts(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const get = (type) => parts.find((p) => p.type === type)?.value;
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    ymd: `${get('year')}-${get('month')}-${get('day')}`,
  };
}

function classifyTodayActivity(status, activity) {
  if (activity.type !== 'CHECKIN' || activity.status !== 'PUBLISHED') return 'skip';
  if (status === 'COMPLETED') return 'done';
  if (status === 'INCOMPLETE') return 'pending';
  return 'skip';
}

function findDayStatus(calendar, todayKey) {
  return calendar.days.find((day) => day.date === todayKey)?.status || 'NO_REQUIREMENT';
}

function buildHomeStatCards(input) {
  return [
    { key: 'streak', label: '最长连续', value: String(input.maxStreak), unit: '天', tone: 'streak' },
  ];
}

async function createPublishedCheckin(token, title, keyPrefix) {
  const startAt = new Date(Date.now() - 2 * 86400000).toISOString();
  const act = await api('/activities', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': idem(keyPrefix) },
    body: {
      type: 'CHECKIN',
      title,
      joinPolicy: 'DIRECT',
      startAt,
      rules: checkinRules(),
    },
  });
  assert(act.status === 201 && okEnvelope(act.json), `create ${title}: ${act.status} ${JSON.stringify(act.json)}`);
  const id = act.json.data.id;
  const publish = await api(`/activities/${id}/publish`, { method: 'POST', token });
  assert(publish.status === 200 && okEnvelope(publish.json), `publish ${title}: ${publish.status}`);
  return publish.json.data || { ...act.json.data, status: 'PUBLISHED', id };
}

async function createPublishedSignin(token, title, keyPrefix) {
  const startAt = new Date(Date.now() - 2 * 86400000).toISOString();
  const act = await api('/activities', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': idem(keyPrefix) },
    body: {
      type: 'SIGNIN',
      title,
      joinPolicy: 'DIRECT',
      startAt,
      rules: {
        frequencyType: 'DAILY',
        dailySubmissionLimit: 1,
        allowViewOthers: false,
        contentRule: {
          text: { enabled: false },
          image: { enabled: false },
          file: { enabled: false },
          minimumContentTypes: 0,
        },
      },
    },
  });
  assert(act.status === 201 && okEnvelope(act.json), `create signin: ${act.status} ${JSON.stringify(act.json)}`);
  const id = act.json.data.id;
  const publish = await api(`/activities/${id}/publish`, { method: 'POST', token });
  assert(publish.status === 200 && okEnvelope(publish.json), `publish signin: ${publish.status}`);
  return { id, type: 'SIGNIN', status: 'PUBLISHED', title };
}

/** Mirror loadHomeDashboard composition against live APIs. */
async function composeDashboard(token, now) {
  const year = now.year;
  const month = now.month;
  const todayKey = now.ymd;

  const [monthRes, actRes] = await Promise.all([
    api(`/statistics/calendar/month?year=${year}&month=${month}`, { token }),
    api('/activities?page=1&pageSize=20&status=PUBLISHED', { token }),
  ]);
  assert(monthRes.status === 200 && okEnvelope(monthRes.json), `month all ${monthRes.status}`);
  assert(actRes.status === 200 && okEnvelope(actRes.json), `activities ${actRes.status}`);

  const monthAll = monthRes.json.data;
  const ongoing = (actRes.json.data.items || []).filter((item) => item.status === 'PUBLISHED');
  const checkins = ongoing.filter((item) => item.type === 'CHECKIN').slice(0, MAX_TODAY_ACTIVITY_LOOKUPS);

  const classified = [];
  for (const activity of checkins) {
    try {
      const cal = await api(
        `/statistics/calendar/month?year=${year}&month=${month}&activityId=${activity.id}`,
        { token },
      );
      if (cal.status === 200 && okEnvelope(cal.json)) {
        const status = findDayStatus(cal.json.data, todayKey);
        classified.push({ activity, kind: classifyTodayActivity(status, activity) });
      } else {
        classified.push({ activity, kind: 'skip' });
      }
    } catch {
      classified.push({ activity, kind: 'skip' });
    }
  }

  const pendingToday = classified.filter((row) => row.kind === 'pending').map((row) => row.activity);
  const doneToday = classified.filter((row) => row.kind === 'done').map((row) => row.activity);
  const stats = buildHomeStatCards({
    maxStreak: monthAll.summary.maxStreak,
  });

  return {
    todayKey,
    monthAll,
    ongoing,
    pendingToday,
    doneToday,
    stats,
    empty: ongoing.length === 0 && pendingToday.length === 0 && doneToday.length === 0,
  };
}

async function main() {
  const r = createReporter();
  const now = shanghaiParts(0);

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M5-FE-05') ? 0 : 1);
  }

  let owner;
  let emptyUser;
  try {
    owner = await login(uid('m5fe05-owner'));
    emptyUser = await login(uid('m5fe05-empty'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M5-FE-05') ? 0 : 1);
  }

  // 空用户：无进行中活动 → empty，四卡为 0
  try {
    const dash = await composeDashboard(emptyUser.accessToken, now);
    assert(dash.empty === true, 'empty user should have empty dashboard');
    assert(dash.ongoing.length === 0, 'empty ongoing');
    assert(dash.pendingToday.length === 0 && dash.doneToday.length === 0, 'empty today lists');
    assert(dash.stats.every((card) => card.value === '0'), `stats not zero: ${JSON.stringify(dash.stats)}`);
    r.pass('empty-dashboard', `today=${dash.todayKey}`);
  } catch (error) {
    r.fail('empty-dashboard', error.message);
  }

  let checkinA = null;
  let checkinB = null;
  let signinAct = null;

  try {
    checkinA = await createPublishedCheckin(owner.accessToken, 'M5FE05待办打卡', 'm5fe05-a');
    checkinB = await createPublishedCheckin(owner.accessToken, 'M5FE05将完成打卡', 'm5fe05-b');
    signinAct = await createPublishedSignin(owner.accessToken, 'M5FE05签到不进今日', 'm5fe05-s');
    r.pass('seed-published-activities', `A=${checkinA.id} B=${checkinB.id} S=${signinAct.id}`);
  } catch (error) {
    r.fail('seed-published-activities', error.message);
    process.exit(r.print('M5-FE-05') ? 0 : 1);
  }

  // 打卡前：今日待办应含 A/B；签到不进分类；指标四卡形状正确
  try {
    const dash = await composeDashboard(owner.accessToken, now);
    assert(dash.ongoing.some((a) => a.id === checkinA.id), 'ongoing missing A');
    assert(dash.ongoing.some((a) => a.id === checkinB.id), 'ongoing missing B');
    assert(dash.ongoing.some((a) => a.id === signinAct.id), 'ongoing missing SIGNIN');
    assert(
      dash.pendingToday.some((a) => a.id === checkinA.id),
      'pending missing A',
    );
    assert(
      dash.pendingToday.some((a) => a.id === checkinB.id),
      'pending missing B',
    );
    assert(
      !dash.pendingToday.some((a) => a.id === signinAct.id),
      'SIGNIN must not enter pendingToday',
    );
    assert(dash.doneToday.length === 0, `unexpected done ${dash.doneToday.length}`);
    assert(dash.pendingToday.length >= 2, 'pending today count');
    assert(dash.ongoing.length >= 1, 'ongoing count');
    assert(dash.stats.length === 1, 'stats card count');
    assert(dash.stats[0].label === '最长连续', 'streak card');
    assert(typeof dash.monthAll.summary.maxStreak === 'number', 'maxStreak type');
    assert(typeof dash.monthAll.summary.completedDays === 'number', 'completedDays type');
    r.pass(
      'dashboard-before-checkin',
      `pending=${dash.pendingToday.length} ongoing=${dash.ongoing.length} streak=${dash.stats[0].value}`,
    );
  } catch (error) {
    r.fail('dashboard-before-checkin', error.message);
  }

  // 完成 B → 待办去掉 B，已完成含 B；连续天数有信号
  let submissionId = '';
  try {
    const created = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m5fe05-ck') },
      body: { activityId: checkinB.id, title: '联调打卡', text: 'M5FE05首页看板提交' },
    });
    assert(
      (created.status === 200 || created.status === 201) && okEnvelope(created.json),
      `checkin ${created.status} ${JSON.stringify(created.json)}`,
    );
    submissionId = created.json.data.id;
    r.pass('checkin-create', `${submissionId}`);
  } catch (error) {
    r.fail('checkin-create', error.message);
  }

  await sleep(200);

  try {
    const dash = await composeDashboard(owner.accessToken, now);
    assert(
      dash.pendingToday.some((a) => a.id === checkinA.id),
      'A still pending',
    );
    assert(
      !dash.pendingToday.some((a) => a.id === checkinB.id),
      'B should leave pending',
    );
    assert(
      dash.doneToday.some((a) => a.id === checkinB.id),
      'B should be in doneToday',
    );
    assert(dash.pendingToday.length >= 1, 'pending remains after checkin');
    assert(dash.doneToday.length >= 1, 'done after checkin');
    assert(dash.ongoing.length >= 1, 'ongoing remains after checkin');
    assert(dash.monthAll.summary.completedDays >= 1, `completedDays=${dash.monthAll.summary.completedDays}`);
    assert(Number(dash.stats[0].value) === dash.monthAll.summary.maxStreak, 'streak card sync');
    assert(dash.empty === false, 'dashboard not empty after seed');
    r.pass(
      'dashboard-after-checkin',
      `pending=${dash.pendingToday.length} done=${dash.doneToday.length} ongoing=${dash.ongoing.length} streak=${dash.stats[0].value}`,
    );
  } catch (error) {
    r.fail('dashboard-after-checkin', error.message);
  }

  // 单活动月历当日 COMPLETED（对齐今日已完成入口数据源）
  try {
    const res = await api(
      `/statistics/calendar/month?year=${now.year}&month=${now.month}&activityId=${checkinB.id}`,
      { token: owner.accessToken },
    );
    assert(res.status === 200 && okEnvelope(res.json), `act month ${res.status}`);
    const status = findDayStatus(res.json.data, now.ymd);
    assert(status === 'COMPLETED', `B today status=${status}`);
    r.pass('activity-day-completed', `date=${now.ymd}`);
  } catch (error) {
    r.fail('activity-day-completed', error.message);
  }

  // 未完成活动当日 INCOMPLETE
  try {
    const res = await api(
      `/statistics/calendar/month?year=${now.year}&month=${now.month}&activityId=${checkinA.id}`,
      { token: owner.accessToken },
    );
    assert(res.status === 200 && okEnvelope(res.json), `act A month ${res.status}`);
    const status = findDayStatus(res.json.data, now.ymd);
    assert(status === 'INCOMPLETE', `A today status=${status}`);
    r.pass('activity-day-incomplete', `date=${now.ymd}`);
  } catch (error) {
    r.fail('activity-day-incomplete', error.message);
  }

  // PUBLISHED 列表契约（首页 ongoing）
  try {
    const res = await api('/activities?page=1&pageSize=20&status=PUBLISHED', {
      token: owner.accessToken,
    });
    assert(res.status === 200 && okEnvelope(res.json), `list ${res.status}`);
    const items = res.json.data.items || [];
    assert(Array.isArray(items), 'items not array');
    assert(items.every((item) => item.status === 'PUBLISHED'), 'non-PUBLISHED leaked');
    r.pass('list-published-only', `count=${items.length}`);
  } catch (error) {
    r.fail('list-published-only', error.message);
  }

  // 未登录：统计与活动列表应 401（首页登录门禁不发这些请求）
  try {
    const monthAnon = await api(`/statistics/calendar/month?year=${now.year}&month=${now.month}`);
    assert(monthAnon.status === 401, `month anon ${monthAnon.status}`);
    const actAnon = await api('/activities?page=1&pageSize=20&status=PUBLISHED');
    assert(actAnon.status === 401, `act anon ${actAnon.status}`);
    r.pass('reject-anonymous', 'month+activities 401');
  } catch (error) {
    r.fail('reject-anonymous', error.message);
  }

  process.exit(r.print('M5-FE-05') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
