/**
 * M14-FE-04 完成统计本机 HTTP 联调（completion-statistics）。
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

function ymd(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const read = (type) => parts.find((part) => part.type === type)?.value || '01';
  return `${read('year')}-${read('month')}-${read('day')}`;
}

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M14-FE-04') ? 0 : 1);
  }

  let owner;
  let member;
  let outsider;
  try {
    owner = await login(uid('m14fe04-owner'));
    member = await login(uid('m14fe04-member'));
    outsider = await login(uid('m14fe04-out'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M14-FE-04') ? 0 : 1);
  }

  let groupId = '';
  let taskId = '';
  const from = ymd(-7);
  const to = ymd(0);

  try {
    const marker = Date.now().toString(16).slice(-6);
    const group = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m14fe04-g') },
      body: {
        name: `M14FE04统计${marker}`,
        visibility: 'DISCOVERABLE',
        joinPolicy: 'DIRECT',
        showMemberList: true,
      },
    });
    assert(okEnvelope(group.json), `group: ${JSON.stringify(group.json)}`);
    groupId = group.json.data.id;

    await api(`/groups/${groupId}/applications`, {
      method: 'POST',
      token: member.accessToken,
      body: {},
    });

    const task = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m14fe04-task') },
      body: {
        type: 'CHECKIN',
        title: '统计导出任务',
        groupId,
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        endAt: isoIn(30 * 24),
        rules: checkinRules(),
      },
    });
    assert(okEnvelope(task.json), `task: ${JSON.stringify(task.json)}`);
    taskId = task.json.data.id;
    await api(`/activities/${taskId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    await api('/checkins', {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m14fe04-ck') },
      body: { activityId: taskId, title: '统计打卡', text: '一次有效提交' },
    });
    r.pass('seed-group-task', `g=${groupId}`);
  } catch (error) {
    r.fail('seed-group-task', error.message);
    process.exit(r.print('M14-FE-04') ? 0 : 1);
  }

  try {
    const stats = await api(
      `/groups/${groupId}/completion-statistics?scopeType=GROUP&periodType=CUSTOM&from=${from}&to=${to}&page=1&pageSize=50`,
      { token: owner.accessToken },
    );
    assert(okEnvelope(stats.json), `stats: ${JSON.stringify(stats.json)}`);
    assert(stats.json.data.completionConfigured === false, 'rule off');
    assert(stats.json.data.totals.validSubmissionCount >= 1, 'valid count');
    assert(stats.json.data.totals.completionRate == null, 'completion null when unconfigured');
    r.pass('owner-group-stats', `valid=${stats.json.data.totals.validSubmissionCount}`);
  } catch (error) {
    r.fail('owner-group-stats', error.message);
  }

  try {
    const denied = await api(
      `/groups/${groupId}/completion-statistics?scopeType=GROUP&periodType=WEEK&from=${from}&to=${to}`,
      { token: member.accessToken },
    );
    assert(
      denied.status === 403 || denied.json?.code === 'FORBIDDEN',
      `member denied: ${JSON.stringify(denied.json)}`,
    );
    const hidden = await api(
      `/groups/${groupId}/completion-statistics?scopeType=GROUP&periodType=WEEK&from=${from}&to=${to}`,
      { token: outsider.accessToken },
    );
    assert(notFound(hidden), `outsider: ${JSON.stringify(hidden.json)}`);
    r.pass('stats-permission', 'member 403 / outsider 404');
  } catch (error) {
    r.fail('stats-permission', error.message);
  }

  try {
    const taskStats = await api(
      `/groups/${groupId}/completion-statistics?scopeType=TASK&scopeId=${taskId}&periodType=CUSTOM&from=${from}&to=${to}&page=1&pageSize=50`,
      { token: owner.accessToken },
    );
    if (taskStats.json?.code === 'CONFLICT') {
      r.pass('task-stats-or-conflict', 'CONFLICT（投影未校准，与 BE 契约一致）');
    } else {
      assert(okEnvelope(taskStats.json), `task stats: ${JSON.stringify(taskStats.json)}`);
      assert(taskStats.json.data.scopeType === 'TASK', 'scope TASK');
      r.pass('task-stats-or-conflict', 'ok');
    }
  } catch (error) {
    r.fail('task-stats-or-conflict', error.message);
  }

  process.exit(r.print('M14-FE-04') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
