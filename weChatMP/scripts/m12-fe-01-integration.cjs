/**
 * M12-FE-01 圈子详情多任务列表本机 HTTP 联调。
 * 对齐 services/activities.ts `groupId` 筛选与 M12-BE-01 / activity-contract：
 *   GET /activities?groupId=&page=&pageSize=
 * 覆盖：同圈多任务分页、草稿仅创建者、跨圈/非成员/退圈 404、圈内创建入口所需契约。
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
  return (
    res.status === 404 ||
    res.json?.code === 'RESOURCE_NOT_FOUND' ||
    res.json?.code === 404
  );
}

function items(res) {
  return res.json?.data?.items || [];
}

async function createCheckin(token, title, groupId, key) {
  const created = await api('/activities', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': idem(key) },
    body: {
      type: 'CHECKIN',
      title,
      groupId,
      timezone: 'Asia/Shanghai',
      startAt: isoIn(-1),
      rules: checkinRules(),
    },
  });
  assert(okEnvelope(created.json), `create ${title}: ${JSON.stringify(created.json)}`);
  return created.json.data;
}

async function publish(token, activityId, key) {
  const published = await api(`/activities/${activityId}/publish`, {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': idem(key) },
    body: {},
  });
  assert(okEnvelope(published.json), `publish ${activityId}: ${JSON.stringify(published.json)}`);
  return published.json.data;
}

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M12-FE-01') ? 0 : 1);
  }

  let owner;
  let member;
  let outsider;
  try {
    owner = await login(uid('m12fe01-owner'));
    member = await login(uid('m12fe01-member'));
    outsider = await login(uid('m12fe01-out'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M12-FE-01') ? 0 : 1);
  }

  let groupId = '';
  let otherGroupId = '';
  let taskA = null;
  let taskB = null;
  let draft = null;
  let otherTask = null;

  try {
    const group = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m12fe01-g') },
      body: {
        name: 'M12FE01多任务圈',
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

    const other = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m12fe01-og') },
      body: {
        name: 'M12FE01其他圈',
        visibility: 'PRIVATE',
        joinPolicy: 'APPROVAL',
        showMemberList: false,
      },
    });
    assert(okEnvelope(other.json), `other group: ${JSON.stringify(other.json)}`);
    otherGroupId = other.json.data.id;

    taskA = await createCheckin(owner.accessToken, 'M12FE01任务A', groupId, 'm12fe01-a');
    taskB = await createCheckin(owner.accessToken, 'M12FE01任务B', groupId, 'm12fe01-b');
    draft = await createCheckin(owner.accessToken, 'M12FE01草稿', groupId, 'm12fe01-d');
    otherTask = await createCheckin(owner.accessToken, 'M12FE01外圈任务', otherGroupId, 'm12fe01-o');
    await publish(owner.accessToken, taskA.id, 'm12fe01-pa');
    await publish(owner.accessToken, taskB.id, 'm12fe01-pb');
    await publish(owner.accessToken, otherTask.id, 'm12fe01-po');
    r.pass('seed-multi-tasks', `group=${groupId} a=${taskA.id} b=${taskB.id} draft=${draft.id}`);
  } catch (error) {
    r.fail('seed-multi-tasks', error.message);
    process.exit(r.print('M12-FE-01') ? 0 : 1);
  }

  try {
    const page1 = await api(
      `/activities?groupId=${encodeURIComponent(groupId)}&page=1&pageSize=1`,
      { token: member.accessToken },
    );
    assert(page1.status === 200 && okEnvelope(page1.json), `page1: ${JSON.stringify(page1.json)}`);
    assert(page1.json.data.total >= 2, `total=${page1.json.data.total}`);
    assert(items(page1).length === 1, `page1 size=${items(page1).length}`);
    const page2 = await api(
      `/activities?groupId=${encodeURIComponent(groupId)}&page=2&pageSize=1`,
      { token: member.accessToken },
    );
    assert(page2.status === 200 && okEnvelope(page2.json), `page2: ${JSON.stringify(page2.json)}`);
    assert(items(page2).length === 1, `page2 size=${items(page2).length}`);
    const ids = [...items(page1), ...items(page2)].map((row) => row.id);
    assert(ids.includes(taskA.id) && ids.includes(taskB.id), `paged ids=${ids.join(',')}`);
    assert(!ids.includes(otherTask.id), 'other group task leaked into pagination');
    r.pass('member-paginate-two-tasks', `ids=${ids.join(',')}`);
  } catch (error) {
    r.fail('member-paginate-two-tasks', error.message);
  }

  try {
    const listed = await api(
      `/activities?groupId=${encodeURIComponent(groupId)}&page=1&pageSize=20`,
      { token: member.accessToken },
    );
    assert(okEnvelope(listed.json), `member list: ${JSON.stringify(listed.json)}`);
    const ids = items(listed).map((row) => row.id);
    assert(ids.includes(taskA.id) && ids.includes(taskB.id), 'published missing');
    assert(!ids.includes(draft.id), 'member must not see others draft');
    assert(!ids.includes(otherTask.id), 'cross-group task leaked');
    assert(
      items(listed).every((row) => row.groupId === groupId),
      'non-group rows in scoped list',
    );
    r.pass('member-sees-published-only', `count=${ids.length}`);
  } catch (error) {
    r.fail('member-sees-published-only', error.message);
  }

  try {
    const listed = await api(
      `/activities?groupId=${encodeURIComponent(groupId)}&page=1&pageSize=20`,
      { token: owner.accessToken },
    );
    assert(okEnvelope(listed.json), `owner list: ${JSON.stringify(listed.json)}`);
    const ids = items(listed).map((row) => row.id);
    assert(ids.includes(draft.id), 'owner must see own draft');
    const draftRow = items(listed).find((row) => row.id === draft.id);
    assert(draftRow?.status === 'DRAFT', `draft status=${draftRow?.status}`);
    r.pass('owner-sees-own-draft', draft.id);
  } catch (error) {
    r.fail('owner-sees-own-draft', error.message);
  }

  try {
    const denied = await api(
      `/activities?groupId=${encodeURIComponent(groupId)}&page=1&pageSize=20`,
      { token: outsider.accessToken },
    );
    assert(notFound(denied), `outsider: ${JSON.stringify(denied.json)}`);
    r.pass('outsider-group-denied', denied.json.code || String(denied.status));
  } catch (error) {
    r.fail('outsider-group-denied', error.message);
  }

  try {
    const denied = await api(
      `/activities?groupId=${encodeURIComponent(otherGroupId)}&page=1&pageSize=20`,
      { token: member.accessToken },
    );
    assert(notFound(denied), `cross-group: ${JSON.stringify(denied.json)}`);
    r.pass('member-cross-group-denied', denied.json.code || String(denied.status));
  } catch (error) {
    r.fail('member-cross-group-denied', error.message);
  }

  try {
    const leave = await api(`/groups/${groupId}/leave`, {
      method: 'POST',
      token: member.accessToken,
      body: {},
    });
    assert(okEnvelope(leave.json) || leave.status === 200, `leave: ${JSON.stringify(leave.json)}`);
    const after = await api(
      `/activities?groupId=${encodeURIComponent(groupId)}&page=1&pageSize=20`,
      { token: member.accessToken },
    );
    assert(notFound(after), `after leave: ${JSON.stringify(after.json)}`);
    r.pass('leave-revokes-task-list', after.json.code || String(after.status));
  } catch (error) {
    r.fail('leave-revokes-task-list', error.message);
  }

  try {
    const created = await createCheckin(
      owner.accessToken,
      'M12FE01圈内再创建',
      groupId,
      'm12fe01-create',
    );
    assert(created.groupId === groupId, `created.groupId=${created.groupId}`);
    const listed = await api(
      `/activities?groupId=${encodeURIComponent(groupId)}&page=1&pageSize=50`,
      { token: owner.accessToken },
    );
    assert(okEnvelope(listed.json), `relist: ${JSON.stringify(listed.json)}`);
    assert(
      items(listed).some((row) => row.id === created.id),
      'create-from-circle missing in group list',
    );
    r.pass('create-with-groupId-lists-back', created.id);
  } catch (error) {
    r.fail('create-with-groupId-lists-back', error.message);
  }

  process.exit(r.print('M12-FE-01') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
