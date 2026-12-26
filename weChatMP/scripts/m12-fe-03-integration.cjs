/**
 * M12-FE-03 打卡计划本机 HTTP 联调。
 * 对齐 plan-contract / M12-PM-01：
 *   计划 CRUD 与生命周期、planId 归属、bind/required/unbind、草稿对成员不可见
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
  return res.status === 404 || res.json?.code === 'RESOURCE_NOT_FOUND' || res.json?.code === 404;
}

function todayYmd() {
  return new Date().toISOString().slice(0, 10);
}

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M12-FE-03') ? 0 : 1);
  }

  let owner;
  let member;
  let outsider;
  try {
    owner = await login(uid('m12fe03-owner'));
    member = await login(uid('m12fe03-member'));
    outsider = await login(uid('m12fe03-out'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M12-FE-03') ? 0 : 1);
  }

  let groupId = '';
  let planId = '';
  let independentId = '';
  let plannedId = '';

  try {
    const marker = Date.now().toString(16).slice(-6);
    const group = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m12fe03-g') },
      body: {
        name: `M12FE03计划圈${marker}`,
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
      headers: { 'Idempotency-Key': idem('m12fe03-plan') },
      body: {
        name: `十一月共读${marker}`,
        goal: '计划非必选；单次打卡≠计划完成',
        timezone: 'Asia/Shanghai',
        startDate: todayYmd(),
      },
    });
    assert(okEnvelope(plan.json) || plan.status === 201, `plan: ${JSON.stringify(plan.json)}`);
    planId = plan.json.data.id;
    assert(plan.json.data.status === 'DRAFT', `expected DRAFT got ${plan.json.data.status}`);
    r.pass('seed-group-plan', `g=${groupId} p=${planId}`);
  } catch (error) {
    r.fail('seed-group-plan', error.message);
    process.exit(r.print('M12-FE-03') ? 0 : 1);
  }

  try {
    const memberDraft = await api(`/plans/${planId}`, { token: member.accessToken });
    assert(notFound(memberDraft), `member draft: ${JSON.stringify(memberDraft.json)}`);
    const memberList = await api(`/groups/${groupId}/plans?page=1&pageSize=20`, {
      token: member.accessToken,
    });
    assert(okEnvelope(memberList.json), `member list: ${JSON.stringify(memberList.json)}`);
    assert(
      !(memberList.json.data.items || []).some((row) => row.id === planId),
      'draft leaked to member list',
    );
    r.pass('draft-hidden-from-member', 'ok');
  } catch (error) {
    r.fail('draft-hidden-from-member', error.message);
  }

  try {
    const independent = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m12fe03-ind') },
      body: {
        type: 'CHECKIN',
        title: '独立打卡任务',
        groupId,
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        rules: checkinRules(),
      },
    });
    assert(okEnvelope(independent.json), `independent: ${JSON.stringify(independent.json)}`);
    independentId = independent.json.data.id;
    assert(
      independent.json.data.planId == null || independent.json.data.planId === undefined,
      'independent should have null planId',
    );

    const planned = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m12fe03-planned') },
      body: {
        type: 'CHECKIN',
        title: '计划内任务',
        groupId,
        planId,
        requiredInPlan: true,
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        endAt: isoIn(30 * 24),
        rules: checkinRules(),
      },
    });
    assert(okEnvelope(planned.json), `planned: ${JSON.stringify(planned.json)}`);
    plannedId = planned.json.data.id;
    assert(planned.json.data.planId === planId, `planId=${planned.json.data.planId}`);
    assert(planned.json.data.requiredInPlan === false, 'legacy requiredInPlan true must stay optional');
    assert(planned.json.data.status === 'DRAFT', 'create task stays DRAFT');
    r.pass('create-independent-and-planned', `ind=${independentId} planned=${plannedId}`);
  } catch (error) {
    r.fail('create-independent-and-planned', error.message);
  }

  try {
    const published = await api(`/plans/${planId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    assert(okEnvelope(published.json), `publish plan: ${JSON.stringify(published.json)}`);
    assert(published.json.data.status === 'PUBLISHED', 'plan published');

    const taskStillDraft = await api(`/activities/${plannedId}`, { token: owner.accessToken });
    assert(okEnvelope(taskStillDraft.json), `task detail: ${JSON.stringify(taskStillDraft.json)}`);
    assert(taskStillDraft.json.data.status === 'DRAFT', 'publish plan must not publish tasks');

    const memberList = await api(`/groups/${groupId}/plans?page=1&pageSize=20`, {
      token: member.accessToken,
    });
    assert(okEnvelope(memberList.json), `published list: ${JSON.stringify(memberList.json)}`);
    assert(
      (memberList.json.data.items || []).some((row) => row.id === planId),
      'published plan missing for member',
    );
    r.pass('publish-plan-not-tasks', 'ok');
  } catch (error) {
    r.fail('publish-plan-not-tasks', error.message);
  }

  try {
    await api(`/activities/${independentId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    const bound = await api(`/plans/${planId}/tasks/${independentId}/bind`, {
      method: 'POST',
      token: owner.accessToken,
      body: { requiredInPlan: true },
    });
    assert(okEnvelope(bound.json), `bind: ${JSON.stringify(bound.json)}`);
    const detail = await api(`/plans/${planId}`, { token: owner.accessToken });
    assert(okEnvelope(detail.json), `detail: ${JSON.stringify(detail.json)}`);
    const taskPage = await api(`/plans/${planId}/tasks?page=1&pageSize=50`, { token: owner.accessToken });
    assert(okEnvelope(taskPage.json), `tasks: ${JSON.stringify(taskPage.json)}`);
    const tasks = taskPage.json.data.items || [];
    assert(tasks.some((t) => t.id === independentId), 'bound task missing');
    assert(tasks.some((t) => t.id === plannedId), 'create-with-planId task missing');

    const optional = await api(`/plans/${planId}/tasks/${independentId}/required`, {
      method: 'POST',
      token: owner.accessToken,
      body: { requiredInPlan: false },
    });
    assert(okEnvelope(optional.json), `required: ${JSON.stringify(optional.json)}`);

    const unbound = await api(`/plans/${planId}/tasks/${independentId}/unbind`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    assert(okEnvelope(unbound.json), `unbind: ${JSON.stringify(unbound.json)}`);
    const afterTasks = await api(`/plans/${planId}/tasks?page=1&pageSize=50`, { token: owner.accessToken });
    assert(!(afterTasks.json.data.items || []).some((t) => t.id === independentId), 'unbind failed');
    r.pass('bind-required-unbind', 'ok');
  } catch (error) {
    r.fail('bind-required-unbind', error.message);
  }

  try {
    const denied = await api(`/groups/${groupId}/plans?page=1&pageSize=20`, {
      token: outsider.accessToken,
    });
    assert(notFound(denied), `outsider: ${JSON.stringify(denied.json)}`);
    r.pass('outsider-denied', denied.json?.code || String(denied.status));
  } catch (error) {
    r.fail('outsider-denied', error.message);
  }

  try {
    const listed = await api(
      `/activities?groupId=${encodeURIComponent(groupId)}&page=1&pageSize=50`,
      { token: owner.accessToken },
    );
    assert(okEnvelope(listed.json), `activities: ${JSON.stringify(listed.json)}`);
    const rows = listed.json.data.items || [];
    const indep = rows.find((row) => row.id === independentId);
    assert(indep, 'independent activity missing');
    assert(indep.planId == null || indep.planId === undefined, 'unbound should be independent');
    r.pass('independent-filter-compatible', `total=${listed.json.data.total}`);
  } catch (error) {
    r.fail('independent-filter-compatible', error.message);
  }

  process.exit(r.print('M12-FE-03') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
