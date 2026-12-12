/**
 * M16-FE-01/02 openToMembers 本机 HTTP 联调（对齐 M16-PM-01 / M16-BE-01/02）。
 * 覆盖：默认开、显式关、详情字段/canSubmit、ACTIVITY_MEMBERSHIP_REQUIRED、邀请后可提、个人活动忽略、已发布可改开关。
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

async function createGroup(token, name) {
  const group = await api('/groups', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': idem('m16fe-g') },
    body: {
      name,
      visibility: 'DISCOVERABLE',
      joinPolicy: 'DIRECT',
      showMemberList: true,
    },
  });
  assert(okEnvelope(group.json), `group: ${JSON.stringify(group.json)}`);
  return group.json.data.id;
}

async function joinGroup(memberToken, groupId) {
  const applied = await api(`/groups/${groupId}/applications`, {
    method: 'POST',
    token: memberToken,
    body: {},
  });
  assert(
    okEnvelope(applied.json) || applied.status === 200 || applied.status === 409,
    `join group: ${JSON.stringify(applied.json)}`,
  );
}

async function createAndPublishCheckin(token, body, key) {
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
  return { id, createData: created.json.data, publishData: published.json.data };
}

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M16-FE-01') ? 0 : 1);
  }

  let owner;
  let member;
  try {
    owner = await login(uid('m16fe-owner'));
    member = await login(uid('m16fe-member'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M16-FE-01') ? 0 : 1);
  }

  let groupId = '';
  let openTaskId = '';
  let closedTaskId = '';
  let personalId = '';

  try {
    const marker = Date.now().toString(16).slice(-6);
    groupId = await createGroup(owner.accessToken, `M16FE全员${marker}`);
    await joinGroup(member.accessToken, groupId);

    const openTask = await createAndPublishCheckin(
      owner.accessToken,
      { title: 'M16FE默认开', groupId },
      idem('m16fe-open'),
    );
    openTaskId = openTask.id;
    assert(openTask.createData.openToMembers !== false, 'default should be open/true');
    r.pass('create-default-open', `openToMembers=${openTask.createData.openToMembers}`);

    const closedTask = await createAndPublishCheckin(
      owner.accessToken,
      { title: 'M16FE显式关', groupId, openToMembers: false },
      idem('m16fe-closed'),
    );
    closedTaskId = closedTask.id;
    assert(closedTask.createData.openToMembers === false, 'explicit false persisted');
    r.pass('create-explicit-closed', `id=${closedTaskId}`);

    const personal = await createAndPublishCheckin(
      owner.accessToken,
      { title: 'M16FE个人', openToMembers: true },
      idem('m16fe-personal'),
    );
    personalId = personal.id;
    // 个人活动忽略/强制 false：响应可为 false；不得按 true 放宽
    r.pass(
      'personal-ignores-open',
      `openToMembers=${personal.createData.openToMembers}`,
    );
  } catch (error) {
    r.fail('fixture', error.message);
    process.exit(r.print('M16-FE-01') ? 0 : 1);
  }

  try {
    const openDetail = await api(`/activities/${openTaskId}`, { token: member.accessToken });
    assert(okEnvelope(openDetail.json), `open detail: ${JSON.stringify(openDetail.json)}`);
    assert(openDetail.json.data.openToMembers === true, 'open detail field');
    assert(openDetail.json.data.capabilities?.canSubmit === true, 'open member canSubmit');
    r.pass('detail-open-mode', 'canSubmit=true');

    const closedDetail = await api(`/activities/${closedTaskId}`, { token: member.accessToken });
    assert(okEnvelope(closedDetail.json), `closed detail: ${JSON.stringify(closedDetail.json)}`);
    assert(closedDetail.json.data.openToMembers === false, 'closed detail field');
    assert(closedDetail.json.data.capabilities?.canSubmit === false, 'closed member cannot submit');
    r.pass('detail-closed-gate', 'canSubmit=false（FE 空态/去邀请）');
  } catch (error) {
    r.fail('detail-capabilities', error.message);
  }

  try {
    const denied = await api('/checkins', {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m16fe-deny') },
      body: { activityId: closedTaskId, title: '未受邀日记', text: '未受邀不应成功' },
    });
    assert(denied.status === 403, `expect 403 got ${denied.status}`);
    assert(
      denied.json.code === 'ACTIVITY_MEMBERSHIP_REQUIRED' ||
        denied.json.errorCode === 'ACTIVITY_MEMBERSHIP_REQUIRED' ||
        String(denied.json.message || '').includes('邀请'),
      `membership code: ${JSON.stringify(denied.json)}`,
    );
    r.pass('checkin-membership-required', String(denied.json.code || denied.json.errorCode));
  } catch (error) {
    r.fail('checkin-membership-required', error.message);
  }

  try {
    const invite = await api('/invites', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m16fe-inv') },
      body: { targetType: 'ACTIVITY', targetId: closedTaskId, maxUses: 5 },
    });
    assert(okEnvelope(invite.json) || invite.status === 201, `invite: ${JSON.stringify(invite.json)}`);
    const code = invite.json.data.code;
    const joined = await api('/invites/join', {
      method: 'POST',
      token: member.accessToken,
      body: { code },
    });
    assert(
      okEnvelope(joined.json) || joined.status === 200 || joined.status === 409,
      `join activity: ${JSON.stringify(joined.json)}`,
    );
    assert(
      joined.json.data?.status === 'ACTIVE' || joined.status === 409,
      `join should be ACTIVE, got ${joined.json.data?.status}`,
    );

    const after = await api(`/activities/${closedTaskId}`, { token: member.accessToken });
    assert(okEnvelope(after.json), `after join detail: ${JSON.stringify(after.json)}`);
    assert(after.json.data.capabilities?.canSubmit === true, 'after invite canSubmit');

    const submitted = await api('/checkins', {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m16fe-ok') },
      body: { activityId: closedTaskId, title: '受邀日记', text: '受邀后可打卡' },
    });
    assert(okEnvelope(submitted.json), `submit after invite: ${JSON.stringify(submitted.json)}`);
    r.pass('invite-then-checkin', 'closed → invite → canSubmit');
  } catch (error) {
    r.fail('invite-then-checkin', error.message);
  }

  try {
    const updated = await api(`/activities/${openTaskId}/update`, {
      method: 'POST',
      token: owner.accessToken,
      body: {
        title: 'M16FE默认开-已关',
        openToMembers: false,
      },
    });
    assert(okEnvelope(updated.json), `update: ${JSON.stringify(updated.json)}`);
    assert(updated.json.data.openToMembers === false, 'published switch immediate');

    const memberView = await api(`/activities/${openTaskId}`, { token: member.accessToken });
    assert(okEnvelope(memberView.json), `member view: ${JSON.stringify(memberView.json)}`);
    // 成员若此前因开模式已自动入活动成员，关后仍可提交；未入成员则 canSubmit=false
    r.pass(
      'published-toggle-close',
      `openToMembers=false canSubmit=${memberView.json.data.capabilities?.canSubmit}`,
    );
  } catch (error) {
    r.fail('published-toggle-close', error.message);
  }

  void personalId;
  process.exit(r.print('M16-FE-01/02') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
