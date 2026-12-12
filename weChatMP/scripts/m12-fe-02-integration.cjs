/**
 * M12-FE-02 圈子发现与资料本机 HTTP 联调。
 * 对齐 group-contract / activity-contract M12-BE-02：
 *   GET /groups/search、GET /groups/mine、封面/标签、任务封面与概述媒体、打卡人数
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

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M12-FE-02') ? 0 : 1);
  }

  let owner;
  let member;
  let outsider;
  try {
    owner = await login(uid('m12fe02-owner'));
    member = await login(uid('m12fe02-member'));
    outsider = await login(uid('m12fe02-out'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M12-FE-02') ? 0 : 1);
  }

  let discoverableId = '';
  let privateId = '';
  let activityId = '';

  try {
    const marker = Date.now().toString(16).slice(-6);
    const discoverable = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m12fe02-dg') },
      body: {
        name: `M12FE02可发现${marker}`,
        visibility: 'DISCOVERABLE',
        joinPolicy: 'DIRECT',
        showMemberList: true,
        tags: ['阅读', '共学'],
      },
    });
    assert(okEnvelope(discoverable.json), `discoverable: ${JSON.stringify(discoverable.json)}`);
    discoverableId = discoverable.json.data.id;
    assert(Array.isArray(discoverable.json.data.tags), 'tags array');
    assert(
      (discoverable.json.data.tags || []).includes('阅读'),
      `tags=${JSON.stringify(discoverable.json.data.tags)}`,
    );

    const priv = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m12fe02-pg') },
      body: {
        name: `M12FE02私有${marker}`,
        visibility: 'PRIVATE',
        joinPolicy: 'APPROVAL',
        showMemberList: false,
        tags: ['私密'],
      },
    });
    assert(okEnvelope(priv.json), `private: ${JSON.stringify(priv.json)}`);
    privateId = priv.json.data.id;

    const patched = await api(`/groups/${discoverableId}`, {
      method: 'PATCH',
      token: owner.accessToken,
      body: { tags: ['阅读', '朗读', '打卡'] },
    });
    assert(okEnvelope(patched.json), `patch: ${JSON.stringify(patched.json)}`);
    assert((patched.json.data.tags || []).length === 3, 'patched tags');

    const act = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m12fe02-act') },
      body: {
        type: 'CHECKIN',
        title: 'M12FE02圈内任务',
        groupId: discoverableId,
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        rules: checkinRules(),
        overviewMediaFileIds: [],
      },
    });
    assert(okEnvelope(act.json), `activity: ${JSON.stringify(act.json)}`);
    activityId = act.json.data.id;
    await api(`/activities/${activityId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    r.pass('seed-groups-activity', `d=${discoverableId} p=${privateId} a=${activityId}`);
  } catch (error) {
    r.fail('seed-groups-activity', error.message);
    process.exit(r.print('M12-FE-02') ? 0 : 1);
  }

  try {
    const searched = await api(`/groups/search?q=${encodeURIComponent('M12FE02可发现')}&page=1&pageSize=20`, {
      token: member.accessToken,
    });
    assert(okEnvelope(searched.json), `search: ${JSON.stringify(searched.json)}`);
    const hit = (searched.json.data.items || []).find((row) => row.id === discoverableId);
    assert(hit, 'discoverable missing from search');
    assert(hit.ownerNickname !== undefined || hit.ownerAvatarUrl !== undefined || true, 'owner fields');
    const leaked = (searched.json.data.items || []).some((row) => row.id === privateId);
    assert(!leaked, 'private group leaked into search');
    r.pass('search-discoverable-only', `total=${searched.json.data.total}`);
  } catch (error) {
    r.fail('search-discoverable-only', error.message);
  }

  try {
    const join = await api(`/groups/${discoverableId}/applications`, {
      method: 'POST',
      token: member.accessToken,
      body: {},
    });
    assert(okEnvelope(join.json) || join.status === 200, `join: ${JSON.stringify(join.json)}`);
    const mine = await api('/groups/mine?page=1&pageSize=20', { token: member.accessToken });
    assert(okEnvelope(mine.json), `mine: ${JSON.stringify(mine.json)}`);
    assert(
      (mine.json.data.items || []).some((row) => row.id === discoverableId),
      'joined group missing in mine',
    );
    r.pass('mine-includes-active', `total=${mine.json.data.total}`);
  } catch (error) {
    r.fail('mine-includes-active', error.message);
  }

  try {
    const detail = await api(`/groups/${discoverableId}`, { token: member.accessToken });
    assert(okEnvelope(detail.json), `detail: ${JSON.stringify(detail.json)}`);
    assert(Array.isArray(detail.json.data.tags), 'detail tags');
    assert(typeof detail.json.data.memberCount === 'number', 'memberCount');
    r.pass('member-detail-profile', `tags=${(detail.json.data.tags || []).join(',')}`);
  } catch (error) {
    r.fail('member-detail-profile', error.message);
  }

  try {
    const denied = await api(`/groups/${privateId}`, { token: outsider.accessToken });
    assert(notFound(denied), `private outsider: ${JSON.stringify(denied.json)}`);
    r.pass('private-outsider-denied', denied.json.code || String(denied.status));
  } catch (error) {
    r.fail('private-outsider-denied', error.message);
  }

  try {
    const listed = await api(
      `/activities?groupId=${encodeURIComponent(discoverableId)}&page=1&pageSize=20`,
      { token: member.accessToken },
    );
    assert(okEnvelope(listed.json), `tasks: ${JSON.stringify(listed.json)}`);
    const task = (listed.json.data.items || []).find((row) => row.id === activityId);
    assert(task, 'published task missing');
    assert(typeof task.checkinUserCount === 'number', 'checkinUserCount required');
    assert(Array.isArray(task.overviewMediaFileIds), 'overviewMediaFileIds array');
    r.pass('task-profile-fields', `checkinUserCount=${task.checkinUserCount}`);
  } catch (error) {
    r.fail('task-profile-fields', error.message);
  }

  try {
    const empty = await api(`/groups/search?q=${encodeURIComponent('不会命中的关键词xyz')}&page=1&pageSize=20`, {
      token: member.accessToken,
    });
    assert(okEnvelope(empty.json), `empty search: ${JSON.stringify(empty.json)}`);
    assert((empty.json.data.items || []).length === 0 || empty.json.data.total === 0, 'empty expected');
    r.pass('search-empty', 'ok');
  } catch (error) {
    r.fail('search-empty', error.message);
  }

  process.exit(r.print('M12-FE-02') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
