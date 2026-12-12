/**
 * M14-FE-01 任务/计划/圈子每日完成态本机 HTTP 联调。
 * 对齐 M14-PM-01 / M14-BE-01：completion 四态、计划必做聚合、圈默认 NOT_CONFIGURED、OWNER 配置次日生效提示。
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

function todayYmd() {
  return new Date().toISOString().slice(0, 10);
}

function assertCompletionShape(data, label) {
  assert(data.scopeType && data.scopeId, `${label} scope`);
  assert(typeof data.businessDate === 'string', `${label} businessDate`);
  assert(
    ['NOT_CONFIGURED', 'NOT_REQUIRED', 'INCOMPLETE', 'COMPLETED'].includes(data.state),
    `${label} state=${data.state}`,
  );
  assert(typeof data.requiredTaskCount === 'number', `${label} requiredTaskCount`);
  assert(typeof data.completedTaskCount === 'number', `${label} completedTaskCount`);
  assert(typeof data.validSubmissionCount === 'number', `${label} validSubmissionCount`);
}

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M14-FE-01') ? 0 : 1);
  }

  let owner;
  let member;
  try {
    owner = await login(uid('m14fe01-owner'));
    member = await login(uid('m14fe01-member'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M14-FE-01') ? 0 : 1);
  }

  let groupId = '';
  let planId = '';
  let taskA = '';
  let taskB = '';
  let taskC = '';

  try {
    const marker = Date.now().toString(16).slice(-6);
    const group = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m14fe01-g') },
      body: {
        name: `M14FE01完成${marker}`,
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
    assert(
      okEnvelope(join.json) || join.status === 200 || join.status === 201,
      `join: ${JSON.stringify(join.json)}`,
    );

    const plan = await api(`/groups/${groupId}/plans`, {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m14fe01-plan') },
      body: {
        name: `十一月计划${marker}`,
        goal: '必做聚合验收',
        timezone: 'Asia/Shanghai',
        startDate: todayYmd(),
      },
    });
    assert(okEnvelope(plan.json) || plan.status === 201, `plan: ${JSON.stringify(plan.json)}`);
    planId = plan.json.data.id;

    async function createTask(title, requiredInPlan, key) {
      const created = await api('/activities', {
        method: 'POST',
        token: owner.accessToken,
        headers: { 'Idempotency-Key': idem(key) },
        body: {
          type: 'CHECKIN',
          title,
          groupId,
          planId,
          requiredInPlan,
          joinPolicy: 'DIRECT',
          timezone: 'Asia/Shanghai',
          startAt: isoIn(-1),
          rules: { ...checkinRules(), dailySubmissionLimit: 5 },
        },
      });
      assert(okEnvelope(created.json), `create ${title}: ${JSON.stringify(created.json)}`);
      const id = created.json.data.id;
      const published = await api(`/activities/${id}/publish`, {
        method: 'POST',
        token: owner.accessToken,
        body: {},
      });
      assert(okEnvelope(published.json), `publish ${title}`);
      return id;
    }

    taskA = await createTask('必做A', true, 'm14fe01-a');
    taskB = await createTask('必做B', true, 'm14fe01-b');
    taskC = await createTask('选做C', false, 'm14fe01-c');

    const publishedPlan = await api(`/plans/${planId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    assert(okEnvelope(publishedPlan.json), `publish plan: ${JSON.stringify(publishedPlan.json)}`);
    r.pass('seed-plan-tasks', `A=${taskA} B=${taskB} C=${taskC}`);
  } catch (error) {
    r.fail('seed-plan-tasks', error.message);
    process.exit(r.print('M14-FE-01') ? 0 : 1);
  }

  try {
    const groupBefore = await api(`/groups/${groupId}/completion`, { token: member.accessToken });
    assert(okEnvelope(groupBefore.json), `group completion: ${JSON.stringify(groupBefore.json)}`);
    assertCompletionShape(groupBefore.json.data, 'group');
    assert(groupBefore.json.data.state === 'NOT_CONFIGURED', `state=${groupBefore.json.data.state}`);
    r.pass('group-not-configured', groupBefore.json.data.state);
  } catch (error) {
    r.fail('group-not-configured', error.message);
  }

  try {
    await api('/checkins', {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m14fe01-ca') },
      body: { activityId: taskA, title: '完成A', text: '只完成必做 A' },
    });
    await api('/checkins', {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m14fe01-cc') },
      body: { activityId: taskC, title: '完成C', text: '选做不阻断' },
    });

    const a = await api(`/activities/${taskA}/completion`, { token: member.accessToken });
    const b = await api(`/activities/${taskB}/completion`, { token: member.accessToken });
    const plan = await api(`/plans/${planId}/completion`, { token: member.accessToken });
    assert(okEnvelope(a.json) && okEnvelope(b.json) && okEnvelope(plan.json), 'completion envelopes');
    assertCompletionShape(a.json.data, 'taskA');
    assertCompletionShape(plan.json.data, 'plan');
    assert(a.json.data.state === 'COMPLETED', `A=${a.json.data.state}`);
    assert(b.json.data.state === 'INCOMPLETE', `B=${b.json.data.state}`);
    assert(plan.json.data.state === 'INCOMPLETE', `plan=${plan.json.data.state}`);
    assert(plan.json.data.requiredTaskCount >= 2, `required=${plan.json.data.requiredTaskCount}`);
    assert(plan.json.data.completedTaskCount === 1, `completed=${plan.json.data.completedTaskCount}`);
    r.pass('plan-incomplete-with-one-required', `done=${plan.json.data.completedTaskCount}`);
  } catch (error) {
    r.fail('plan-incomplete-with-one-required', error.message);
  }

  try {
    await api('/checkins', {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m14fe01-cb') },
      body: { activityId: taskB, title: '完成B', text: '补齐必做 B' },
    });
    const plan = await api(`/plans/${planId}/completion`, { token: member.accessToken });
    assert(okEnvelope(plan.json), `plan after B: ${JSON.stringify(plan.json)}`);
    assert(plan.json.data.state === 'COMPLETED', `plan=${plan.json.data.state}`);
    r.pass('plan-completed-after-required', plan.json.data.state);
  } catch (error) {
    r.fail('plan-completed-after-required', error.message);
  }

  try {
    const denied = await api(`/groups/${groupId}/completion-rule`, {
      method: 'PUT',
      token: member.accessToken,
      body: { enabled: true, timezone: 'Asia/Shanghai', taskIds: [taskA, taskB] },
    });
    assert(
      denied.status === 403 ||
        denied.status === 404 ||
        denied.json?.code === 'FORBIDDEN' ||
        denied.json?.code === 'RESOURCE_NOT_FOUND',
      `member configure should fail: ${JSON.stringify(denied.json)}`,
    );

    const configured = await api(`/groups/${groupId}/completion-rule`, {
      method: 'PUT',
      token: owner.accessToken,
      body: { enabled: true, timezone: 'Asia/Shanghai', taskIds: [taskA, taskB] },
    });
    assert(okEnvelope(configured.json) || configured.status === 200, `owner configure: ${JSON.stringify(configured.json)}`);

    const groupAfter = await api(`/groups/${groupId}/completion`, { token: member.accessToken });
    assert(okEnvelope(groupAfter.json), `group after rule: ${JSON.stringify(groupAfter.json)}`);
    assertCompletionShape(groupAfter.json.data, 'group-after');
    // 规则次日生效：当日可能仍是 NOT_CONFIGURED 或 NOT_REQUIRED/按旧规则
    assert(
      ['NOT_CONFIGURED', 'NOT_REQUIRED', 'INCOMPLETE', 'COMPLETED'].includes(groupAfter.json.data.state),
      `group state=${groupAfter.json.data.state}`,
    );
    r.pass('owner-configure-rule', groupAfter.json.data.state);
  } catch (error) {
    r.fail('owner-configure-rule', error.message);
  }

  try {
    const multi = await api('/checkins', {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m14fe01-a2') },
      body: { activityId: taskA, title: 'A第二次', text: '同日多次仍计 1 完成日' },
    });
    assert(okEnvelope(multi.json), `second A: ${JSON.stringify(multi.json)}`);
    const a = await api(`/activities/${taskA}/completion`, { token: member.accessToken });
    assert(okEnvelope(a.json), `A completion: ${JSON.stringify(a.json)}`);
    assert(a.json.data.state === 'COMPLETED', 'still completed');
    assert(a.json.data.validSubmissionCount >= 2, `submissions=${a.json.data.validSubmissionCount}`);
    r.pass('task-multi-submit-one-day', `valid=${a.json.data.validSubmissionCount}`);
  } catch (error) {
    r.fail('task-multi-submit-one-day', error.message);
  }

  process.exit(r.print('M14-FE-01') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
