/**
 * M14-FE-03 完成榜本机 HTTP 联调。
 * 对齐 M14-BE-03 / M14-PM-01：metricVersion=2、指标/范围/周期、零值成员、圈累计需规则、不改 M10 旧榜。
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
  isoIn,
} = require('./lib/m2-integration-common.cjs');

function notFound(res) {
  return res.status === 404 || res.json?.code === 'RESOURCE_NOT_FOUND';
}

function isoWeek() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(now);
  const read = (type) => Number(parts.find((part) => part.type === type)?.value || 0);
  const year = read('year');
  const month = read('month');
  const day = read('day');
  const d = new Date(Date.UTC(year, month - 1, day));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M14-FE-03') ? 0 : 1);
  }

  let owner;
  let member;
  let outsider;
  try {
    owner = await login(uid('m14fe03-owner'));
    member = await login(uid('m14fe03-member'));
    outsider = await login(uid('m14fe03-out'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M14-FE-03') ? 0 : 1);
  }

  let groupId = '';
  let planId = '';
  let taskId = '';
  const week = isoWeek();

  try {
    const marker = Date.now().toString(16).slice(-6);
    const group = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m14fe03-g') },
      body: {
        name: `M14FE03完成榜${marker}`,
        visibility: 'DISCOVERABLE',
        joinPolicy: 'DIRECT',
        showMemberList: true,
      },
    });
    assert(okEnvelope(group.json), `group: ${JSON.stringify(group.json)}`);
    groupId = group.json.data.id;

    const join = await api(`/groups/${groupId}/applications`, {
      method: 'POST',
      token: member.accessToken,
      body: {},
    });
    assert(okEnvelope(join.json) || join.status === 200, `join: ${JSON.stringify(join.json)}`);

    const plan = await api(`/groups/${groupId}/plans`, {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m14fe03-plan') },
      body: {
        name: `完成榜计划${marker}`,
        goal: 'v2 榜验收',
        timezone: 'Asia/Shanghai',
        startDate: new Date().toISOString().slice(0, 10),
      },
    });
    assert(okEnvelope(plan.json) || plan.status === 201, `plan: ${JSON.stringify(plan.json)}`);
    planId = plan.json.data.id;

    const task = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m14fe03-task') },
      body: {
        type: 'CHECKIN',
        title: '完成榜任务',
        groupId,
        planId,
        requiredInPlan: true,
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        endAt: isoIn(30 * 24),
        rules: checkinRules(),
      },
    });
    assert(okEnvelope(task.json), `task: ${JSON.stringify(task.json)}`);
    taskId = task.json.data.id;

    const pubTask = await api(`/activities/${taskId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    assert(okEnvelope(pubTask.json), `publish task: ${JSON.stringify(pubTask.json)}`);
    const pubPlan = await api(`/plans/${planId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    assert(okEnvelope(pubPlan.json), `publish plan: ${JSON.stringify(pubPlan.json)}`);

    await api('/checkins', {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m14fe03-ck') },
      body: { activityId: taskId, title: '完成榜打卡', text: '一次有效提交' },
    });

    r.pass('seed-group-plan-task', `g=${groupId} t=${taskId}`);
  } catch (error) {
    r.fail('seed-group-plan-task', error.message);
    process.exit(r.print('M14-FE-03') ? 0 : 1);
  }

  try {
    const board = await api(
      `/groups/${groupId}/completion-leaderboard?scopeType=GROUP&metric=VALID_SUBMISSION_COUNT&periodType=WEEK&period=${encodeURIComponent(week)}&page=1&pageSize=20`,
      { token: member.accessToken },
    );
    assert(okEnvelope(board.json), `group count: ${JSON.stringify(board.json)}`);
    assert(board.json.data.metricVersion === 2, `metricVersion=${board.json.data.metricVersion}`);
    assert(Array.isArray(board.json.data.items), 'items array');
    assert(board.json.data.total >= 2, `total=${board.json.data.total}`);
    const memberRow = (board.json.data.items || []).find((row) => row.userId === member.user.id);
    const ownerRow = (board.json.data.items || []).find((row) => row.userId === owner.user.id);
    assert(memberRow, 'member on board');
    assert(ownerRow, 'owner zero-value retained');
    assert(typeof memberRow.value === 'number' && memberRow.value >= 1, `member value=${memberRow.value}`);
    assert(ownerRow.value === 0, `owner value=${ownerRow.value}`);
    r.pass('group-submission-week', `week=${week}`);
  } catch (error) {
    r.fail('group-submission-week', error.message);
  }

  try {
    const denied = await api(
      `/groups/${groupId}/completion-leaderboard?scopeType=GROUP&metric=COMPLETED_DAYS&periodType=WEEK&period=${encodeURIComponent(week)}&page=1&pageSize=20`,
      { token: member.accessToken },
    );
    assert(
      denied.status === 400 || denied.json?.code === 'VALIDATION_FAILED',
      `group completed without rule: ${JSON.stringify(denied.json)}`,
    );
    r.pass('group-completed-needs-rule', 'VALIDATION_FAILED');
  } catch (error) {
    r.fail('group-completed-needs-rule', error.message);
  }

  try {
    const taskBoard = await api(
      `/groups/${groupId}/completion-leaderboard?scopeType=TASK&scopeId=${taskId}&metric=VALID_SUBMISSION_COUNT&periodType=WEEK&period=${encodeURIComponent(week)}&page=1&pageSize=20`,
      { token: member.accessToken },
    );
    assert(okEnvelope(taskBoard.json), `task board: ${JSON.stringify(taskBoard.json)}`);
    assert(taskBoard.json.data.scopeType === 'TASK', 'scope TASK');
    assert(taskBoard.json.data.scopeId === taskId, 'scopeId');

    const planBoard = await api(
      `/groups/${groupId}/completion-leaderboard?scopeType=PLAN&scopeId=${planId}&metric=COMPLETED_DAYS&periodType=ALL&page=1&pageSize=20`,
      { token: member.accessToken },
    );
    assert(okEnvelope(planBoard.json), `plan all: ${JSON.stringify(planBoard.json)}`);
    assert(planBoard.json.data.periodType === 'ALL', 'period ALL');
    assert(planBoard.json.data.period == null || planBoard.json.data.period === null, 'period null');
    r.pass('task-plan-scopes', 'ok');
  } catch (error) {
    r.fail('task-plan-scopes', error.message);
  }

  try {
    const legacy = await api(
      `/groups/${groupId}/leaderboards?metric=WEEKLY_CHECKIN&period=${encodeURIComponent(week)}&page=1&pageSize=20`,
      { token: member.accessToken },
    );
    assert(okEnvelope(legacy.json), `m10 still works: ${JSON.stringify(legacy.json)}`);
    assert(legacy.json.data.metricVersion === 1, `m10 version=${legacy.json.data.metricVersion}`);
    r.pass('m10-leaderboard-untouched', 'metricVersion=1');
  } catch (error) {
    r.fail('m10-leaderboard-untouched', error.message);
  }

  try {
    const denied = await api(
      `/groups/${groupId}/completion-leaderboard?scopeType=GROUP&metric=VALID_SUBMISSION_COUNT&periodType=WEEK&period=${encodeURIComponent(week)}`,
      { token: outsider.accessToken },
    );
    assert(notFound(denied), `outsider: ${JSON.stringify(denied.json)}`);
    r.pass('outsider-404', 'ok');
  } catch (error) {
    r.fail('outsider-404', error.message);
  }

  process.exit(r.print('M14-FE-03') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
