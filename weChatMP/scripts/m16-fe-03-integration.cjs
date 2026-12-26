/**
 * M16-FE-03 列表/计划摘要 openToMembers 本机 HTTP 联调。
 * 覆盖：活动列表、圈任务列表、计划任务摘要字段；FE 短标签「仅受邀」与开/个人无标签。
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

function listHint(row) {
  return row?.groupId && row?.openToMembers === false ? '仅受邀' : '';
}

function todayYmd() {
  return new Date().toISOString().slice(0, 10);
}

async function createAndPublish(token, body, key) {
  const created = await api('/activities', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': key },
    body: {
      type: 'CHECKIN',
      joinPolicy: 'DIRECT',
      timezone: 'Asia/Shanghai',
      startAt: isoIn(-1),
      endAt: isoIn(48),
      rules: {
        ...checkinRules(),
        dailyStartTime: '00:00',
        dailyEndTime: '23:59',
      },
      ...body,
    },
  });
  assert(okEnvelope(created.json), `create: ${JSON.stringify(created.json)}`);
  const id = created.json.data.id;
  const published = await api(`/activities/${id}/publish`, {
    method: 'POST',
    token,
    body: {},
  });
  assert(okEnvelope(published.json), `publish: ${JSON.stringify(published.json)}`);
  return { id, data: published.json.data || created.json.data };
}

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M16-FE-03') ? 0 : 1);
  }

  let owner;
  try {
    owner = await login(uid('m16fe03-owner'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M16-FE-03') ? 0 : 1);
  }

  let groupId = '';
  let openId = '';
  let closedId = '';
  let personalId = '';
  let planId = '';
  let plannedClosedId = '';

  try {
    const marker = Date.now().toString(16).slice(-6);
    const group = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m16fe03-g') },
      body: {
        name: `M16FE03列表${marker}`,
        visibility: 'DISCOVERABLE',
        joinPolicy: 'DIRECT',
        showMemberList: true,
      },
    });
    assert(okEnvelope(group.json), `group: ${JSON.stringify(group.json)}`);
    groupId = group.json.data.id;

    const openTask = await createAndPublish(
      owner.accessToken,
      { title: 'M16FE03默认开', groupId },
      idem('m16fe03-open'),
    );
    openId = openTask.id;

    const closedTask = await createAndPublish(
      owner.accessToken,
      { title: 'M16FE03显式关', groupId, openToMembers: false },
      idem('m16fe03-closed'),
    );
    closedId = closedTask.id;

    const personal = await createAndPublish(
      owner.accessToken,
      { title: 'M16FE03个人', openToMembers: true },
      idem('m16fe03-personal'),
    );
    personalId = personal.id;

    const plan = await api(`/groups/${groupId}/plans`, {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m16fe03-plan') },
      body: {
        name: `M16FE03计划${marker}`,
        timezone: 'Asia/Shanghai',
        startDate: todayYmd(),
      },
    });
    assert(okEnvelope(plan.json) || plan.status === 201, `plan: ${JSON.stringify(plan.json)}`);
    planId = plan.json.data.id;

    const planned = await createAndPublish(
      owner.accessToken,
      {
        title: 'M16FE03计划关任务',
        groupId,
        planId,
        openToMembers: false,
      },
      idem('m16fe03-planned'),
    );
    plannedClosedId = planned.id;

    const publishedPlan = await api(`/plans/${planId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    assert(
      okEnvelope(publishedPlan.json) || publishedPlan.status === 200,
      `plan publish: ${JSON.stringify(publishedPlan.json)}`,
    );

    r.pass('fixture', `g=${groupId} open/closed/personal/plan`);
  } catch (error) {
    r.fail('fixture', error.message);
    process.exit(r.print('M16-FE-03') ? 0 : 1);
  }

  try {
    const list = await api('/activities?page=1&pageSize=50', { token: owner.accessToken });
    assert(okEnvelope(list.json), `activities list: ${JSON.stringify(list.json)}`);
    const items = list.json.data.items || list.json.data || [];
    const openRow = items.find((row) => row.id === openId);
    const closedRow = items.find((row) => row.id === closedId);
    const personalRow = items.find((row) => row.id === personalId);
    assert(openRow, 'open task missing from activities list');
    assert(closedRow, 'closed task missing from activities list');
    assert(personalRow, 'personal task missing from activities list');
    assert(openRow.openToMembers === true, `open list openToMembers=${openRow.openToMembers}`);
    assert(closedRow.openToMembers === false, `closed list openToMembers=${closedRow.openToMembers}`);
    assert(
      personalRow.openToMembers === false,
      `personal list openToMembers=${personalRow.openToMembers}`,
    );
    assert(listHint(openRow) === '', 'open mode must not show list hint');
    assert(listHint(closedRow) === '仅受邀', 'closed group task list hint');
    assert(listHint(personalRow) === '', 'personal must not show 仅受邀');
    r.pass('activities-list-hints', '开无标签 / 关仅受邀 / 个人无标签');
  } catch (error) {
    r.fail('activities-list-hints', error.message);
  }

  try {
    const groupList = await api(
      `/activities?groupId=${encodeURIComponent(groupId)}&page=1&pageSize=50`,
      { token: owner.accessToken },
    );
    assert(okEnvelope(groupList.json), `group activities: ${JSON.stringify(groupList.json)}`);
    const items = groupList.json.data.items || groupList.json.data || [];
    const openRow = items.find((row) => row.id === openId);
    const closedRow = items.find((row) => row.id === closedId);
    assert(openRow && closedRow, 'group list missing open/closed');
    assert(listHint({ ...openRow, groupId }) === '', 'group open hint empty');
    assert(listHint({ ...closedRow, groupId }) === '仅受邀', 'group closed hint');
    r.pass('group-detail-task-hints', '圈独立/圈内任务摘要字段可用');
  } catch (error) {
    r.fail('group-detail-task-hints', error.message);
  }

  try {
    const detail = await api(`/plans/${planId}`, { token: owner.accessToken });
    assert(okEnvelope(detail.json), `plan detail: ${JSON.stringify(detail.json)}`);
    const taskPage = await api(`/plans/${planId}/tasks?page=1&pageSize=50`, { token: owner.accessToken });
    assert(okEnvelope(taskPage.json), `tasks: ${JSON.stringify(taskPage.json)}`);
    const tasks = taskPage.json.data.items || [];
    const planned = tasks.find((row) => row.id === plannedClosedId);
    assert(planned, `planned task missing: ${JSON.stringify(tasks).slice(0, 300)}`);
    assert(
      planned.openToMembers === false,
      `plan task openToMembers=${planned.openToMembers}`,
    );
    assert(
      listHint({ groupId, openToMembers: planned.openToMembers }) === '仅受邀',
      'plan-detail closed task hint',
    );
    r.pass('plan-detail-task-hints', '计划任务摘要含 openToMembers → 仅受邀');
  } catch (error) {
    r.fail('plan-detail-task-hints', error.message);
  }

  process.exit(r.print('M16-FE-03') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
