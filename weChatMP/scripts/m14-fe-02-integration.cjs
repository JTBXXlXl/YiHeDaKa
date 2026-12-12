/**
 * M14-FE-02 圈主管理台本机 HTTP 联调。
 * 对齐 M14-BE-02：成员检索、分组、MANAGE_MEMBERS/MANAGE_CATEGORIES、授权回收；点评仍走 M13 OWNER/ADMIN。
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

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M14-FE-02') ? 0 : 1);
  }

  let owner;
  let admin;
  let member;
  let outsider;
  try {
    owner = await login(uid('m14fe02-owner'));
    admin = await login(uid('m14fe02-admin'));
    member = await login(uid('m14fe02-member'));
    outsider = await login(uid('m14fe02-out'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M14-FE-02') ? 0 : 1);
  }

  let groupId = '';
  let categoryId = '';
  let activityId = '';
  let checkinId = '';

  try {
    const marker = Date.now().toString(16).slice(-6);
    const group = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m14fe02-g') },
      body: {
        name: `M14FE02管理台${marker}`,
        visibility: 'DISCOVERABLE',
        joinPolicy: 'DIRECT',
        showMemberList: true,
      },
    });
    assert(okEnvelope(group.json), `group: ${JSON.stringify(group.json)}`);
    groupId = group.json.data.id;

    for (const user of [admin, member]) {
      const join = await api(`/groups/${groupId}/applications`, {
        method: 'POST',
        token: user.accessToken,
        body: {},
      });
      assert(okEnvelope(join.json) || join.status === 200, `join: ${JSON.stringify(join.json)}`);
    }

    const promote = await api(`/groups/${groupId}/admins/${admin.user.id}`, {
      method: 'PUT',
      token: owner.accessToken,
    });
    assert(okEnvelope(promote.json), `promote: ${JSON.stringify(promote.json)}`);

    const activity = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m14fe02-act') },
      body: {
        type: 'CHECKIN',
        title: '管理台点评任务',
        groupId,
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        endAt: isoIn(30 * 24),
        rules: checkinRules(),
      },
    });
    assert(okEnvelope(activity.json), `activity: ${JSON.stringify(activity.json)}`);
    activityId = activity.json.data.id;
    const published = await api(`/activities/${activityId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    assert(okEnvelope(published.json), `publish: ${JSON.stringify(published.json)}`);

    r.pass('seed-group-members', `g=${groupId}`);
  } catch (error) {
    r.fail('seed-group-members', error.message);
    process.exit(r.print('M14-FE-02') ? 0 : 1);
  }

  try {
    const listed = await api(`/groups/${groupId}/members?page=1&pageSize=20&role=MEMBER`, {
      token: owner.accessToken,
    });
    assert(okEnvelope(listed.json), `members: ${JSON.stringify(listed.json)}`);
    assert(
      (listed.json.data.items || []).some((row) => row.userId === member.user.id),
      'member missing in role filter',
    );

    const searched = await api(
      `/groups/${groupId}/members?page=1&pageSize=20&q=${encodeURIComponent('不会命中的昵称xyz')}`,
      { token: owner.accessToken },
    );
    assert(okEnvelope(searched.json), `search: ${JSON.stringify(searched.json)}`);
    assert((searched.json.data.items || []).length === 0, 'unexpected search hit');

    const outsiderList = await api(`/groups/${groupId}/members?page=1&pageSize=20`, {
      token: outsider.accessToken,
    });
    assert(outsiderList.status === 404 || outsiderList.json.code === 'RESOURCE_NOT_FOUND', 'outsider must 404');
    r.pass('member-search-filters', 'role/q/404 ok');
  } catch (error) {
    r.fail('member-search-filters', error.message);
  }

  try {
    const created = await api(`/groups/${groupId}/member-categories`, {
      method: 'POST',
      token: owner.accessToken,
      body: { name: '早读组' },
    });
    assert(okEnvelope(created.json), `create category: ${JSON.stringify(created.json)}`);
    categoryId = created.json.data.id || created.json.data.Id;
    assert(categoryId, 'category id missing');

    const again = await api(`/groups/${groupId}/member-categories`, {
      method: 'POST',
      token: owner.accessToken,
      body: { name: '早读组' },
    });
    assert(okEnvelope(again.json), `idempotent create: ${JSON.stringify(again.json)}`);
    assert((again.json.data.id || again.json.data.Id) === categoryId, 'duplicate name should return same id');

    const assign = await api(
      `/groups/${groupId}/member-categories/${categoryId}/members/${member.user.id}`,
      { method: 'POST', token: owner.accessToken },
    );
    assert(okEnvelope(assign.json), `assign: ${JSON.stringify(assign.json)}`);
    assert(assign.json.data.assigned === true, 'assigned true');

    const filtered = await api(
      `/groups/${groupId}/members?page=1&pageSize=20&categoryId=${categoryId}`,
      { token: owner.accessToken },
    );
    assert(okEnvelope(filtered.json), `category filter: ${JSON.stringify(filtered.json)}`);
    assert(
      (filtered.json.data.items || []).some((row) => row.userId === member.user.id),
      'category filter missed member',
    );

    const memberCreate = await api(`/groups/${groupId}/member-categories`, {
      method: 'POST',
      token: member.accessToken,
      body: { name: '无权分组' },
    });
    assert(memberCreate.status === 403 || memberCreate.json.code === 'FORBIDDEN', 'member create forbidden');
    r.pass('category-crud-assign', `c=${categoryId}`);
  } catch (error) {
    r.fail('category-crud-assign', error.message);
  }

  try {
    const grant = await api(
      `/groups/${groupId}/members/${member.user.id}/capabilities/MANAGE_CATEGORIES`,
      { method: 'PUT', token: owner.accessToken },
    );
    assert(okEnvelope(grant.json), `grant categories: ${JSON.stringify(grant.json)}`);
    assert(grant.json.data.enabled === true, 'enabled true');

    const listed = await api(`/groups/${groupId}/members/${member.user.id}/capabilities`, {
      token: owner.accessToken,
    });
    assert(okEnvelope(listed.json), `list caps: ${JSON.stringify(listed.json)}`);
    assert(
      (listed.json.data.capabilities || []).includes('MANAGE_CATEGORIES'),
      'MANAGE_CATEGORIES missing',
    );

    const delegated = await api(`/groups/${groupId}/member-categories`, {
      method: 'POST',
      token: member.accessToken,
      body: { name: '委托分组' },
    });
    assert(okEnvelope(delegated.json), `delegated create: ${JSON.stringify(delegated.json)}`);

    const grantMembers = await api(
      `/groups/${groupId}/members/${member.user.id}/capabilities/MANAGE_MEMBERS`,
      { method: 'PUT', token: owner.accessToken },
    );
    assert(okEnvelope(grantMembers.json), `grant members: ${JSON.stringify(grantMembers.json)}`);

    const adminGrant = await api(
      `/groups/${groupId}/members/${admin.user.id}/capabilities/MANAGE_MEMBERS`,
      { method: 'PUT', token: owner.accessToken },
    );
    assert(adminGrant.status === 409 || adminGrant.json.code === 'CONFLICT', 'admin grant must conflict');

    const revoke = await api(
      `/groups/${groupId}/members/${member.user.id}/capabilities/MANAGE_CATEGORIES`,
      { method: 'DELETE', token: owner.accessToken },
    );
    assert(okEnvelope(revoke.json), `revoke: ${JSON.stringify(revoke.json)}`);
    assert(revoke.json.data.enabled === false, 'enabled false');
    r.pass('capability-grant-revoke', 'ok');
  } catch (error) {
    r.fail('capability-grant-revoke', error.message);
  }

  try {
    const third = await login(uid('m14fe02-third'));
    const join = await api(`/groups/${groupId}/applications`, {
      method: 'POST',
      token: third.accessToken,
      body: {},
    });
    assert(okEnvelope(join.json) || join.status === 200, `third join: ${JSON.stringify(join.json)}`);

    const disable = await api(`/groups/${groupId}/members/${third.user.id}/disable`, {
      method: 'POST',
      token: member.accessToken,
      body: { reason: '委托成员禁用验收' },
    });
    assert(okEnvelope(disable.json), `delegated disable: ${JSON.stringify(disable.json)}`);

    const enable = await api(`/groups/${groupId}/members/${third.user.id}/enable`, {
      method: 'POST',
      token: member.accessToken,
      body: {},
    });
    assert(okEnvelope(enable.json), `delegated enable: ${JSON.stringify(enable.json)}`);
    r.pass('delegated-member-ops', 'disable/enable ok');
  } catch (error) {
    r.fail('delegated-member-ops', error.message);
  }

  try {
    const submit = await api('/checkins', {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m14fe02-ck') },
      body: {
        activityId,
        title: '管理台点评日记',
        text: '待圈主点评',
      },
    });
    assert(okEnvelope(submit.json), `checkin: ${JSON.stringify(submit.json)}`);
    checkinId = submit.json.data.id;
    assert(checkinId, 'checkin id');

    const review = await api(`/checkins/${checkinId}/reviews`, {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m14fe02-rv') },
      body: { content: '管理台链路点评通过' },
    });
    assert(okEnvelope(review.json) || review.status === 201, `review: ${JSON.stringify(review.json)}`);

    const memberReview = await api(`/checkins/${checkinId}/reviews`, {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m14fe02-rv-m') },
      body: { content: '成员不应点评' },
    });
    assert(notFound(memberReview), `member review should 404: ${JSON.stringify(memberReview.json)}`);
    r.pass('review-path-owner-only', `ck=${checkinId}`);
  } catch (error) {
    r.fail('review-path-owner-only', error.message);
  }

  try {
    const leave = await api(`/groups/${groupId}/leave`, {
      method: 'POST',
      token: member.accessToken,
    });
    assert(okEnvelope(leave.json), `leave: ${JSON.stringify(leave.json)}`);
    const caps = await api(`/groups/${groupId}/members/${member.user.id}/capabilities`, {
      token: owner.accessToken,
    });
    assert(caps.status === 404 || caps.json.code === 'RESOURCE_NOT_FOUND', 'left member caps hidden');
    r.pass('leave-revokes-capabilities', '404 after leave');
  } catch (error) {
    r.fail('leave-revokes-capabilities', error.message);
  }

  process.exit(r.print('M14-FE-02') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
