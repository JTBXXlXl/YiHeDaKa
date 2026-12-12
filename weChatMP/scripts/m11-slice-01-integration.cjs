/**
 * M11-SLICE-01 圈主查看成员图文打卡本机联调。
 * GET /groups/:groupId/members/:userId/checkins
 * GET /groups/:groupId/checkins/:submissionId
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

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M11-SLICE-01') ? 0 : 1);
  }

  let owner;
  let member;
  let outsider;
  try {
    owner = await login(uid('m11s01-owner'));
    member = await login(uid('m11s01-member'));
    outsider = await login(uid('m11s01-out'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M11-SLICE-01') ? 0 : 1);
  }

  let groupId = '';
  let activityId = '';
  let submissionId = '';

  try {
    const group = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m11s01-g') },
      body: {
        name: 'M11S01圈主查看',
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

    const act = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m11s01-act') },
      body: {
        type: 'CHECKIN',
        title: 'M11S01圈子打卡',
        groupId,
        joinPolicy: 'DIRECT',
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        rules: checkinRules(),
      },
    });
    assert(okEnvelope(act.json), `activity: ${JSON.stringify(act.json)}`);
    activityId = act.json.data.id;
    const published = await api(`/activities/${activityId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    assert(okEnvelope(published.json), `publish: ${JSON.stringify(published.json)}`);

    const invite = await api('/invites', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m11s01-inv') },
      body: { targetType: 'ACTIVITY', targetId: activityId },
    });
    assert(okEnvelope(invite.json), `invite: ${JSON.stringify(invite.json)}`);
    const joined = await api('/invites/join', {
      method: 'POST',
      token: member.accessToken,
      body: { code: invite.json.data.code },
    });
    assert(
      okEnvelope(joined.json) || joined.status === 200,
      `activity join: ${JSON.stringify(joined.json)}`,
    );

    const ck = await api('/checkins', {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m11s01-ck') },
      body: { activityId, title: '联调打卡', text: '成员图文打卡内容' },
    });
    assert(okEnvelope(ck.json), `checkin: ${JSON.stringify(ck.json)}`);
    submissionId = ck.json.data.id;
    r.pass('seed-member-checkin', submissionId);
  } catch (error) {
    r.fail('seed-member-checkin', error.message);
    process.exit(r.print('M11-SLICE-01') ? 0 : 1);
  }

  try {
    const list = await api(
      `/groups/${groupId}/members/${member.user.id}/checkins?page=1&pageSize=20`,
      { token: owner.accessToken },
    );
    assert(okEnvelope(list.json), `list: ${JSON.stringify(list.json)}`);
    const data = list.json.data;
    assert(Array.isArray(data.items), 'items');
    const hit = (data.items || []).find((row) => row.submissionId === submissionId);
    assert(hit, 'seed submission missing from owner list');
    assert(hit.audioAvailable === false, 'slice must not enable audio');
    assert(hit.hasText === true, 'hasText');
    r.pass('owner-list', `total=${data.total} notice=${data.notice || ''}`);
  } catch (error) {
    r.fail('owner-list', error.message);
  }

  try {
    const detail = await api(`/groups/${groupId}/checkins/${submissionId}`, {
      token: owner.accessToken,
    });
    assert(okEnvelope(detail.json), `detail: ${JSON.stringify(detail.json)}`);
    const d = detail.json.data;
    assert(d.submissionId === submissionId, 'submissionId');
    assert(d.audioAvailable === false, 'detail audio closed');
    assert(
      !(d.files || []).some((f) => f.category === 'AUDIO'),
      'AUDIO files must be filtered in slice',
    );
    r.pass('owner-detail', d.status);
  } catch (error) {
    r.fail('owner-detail', error.message);
  }

  try {
    const denied = await api(
      `/groups/${groupId}/members/${member.user.id}/checkins?page=1&pageSize=20`,
      { token: member.accessToken },
    );
    assert(
      denied.status === 403 || denied.json.code === 'FORBIDDEN',
      `member list: ${JSON.stringify(denied.json)}`,
    );
    r.pass('member-denied', denied.json.code || String(denied.status));
  } catch (error) {
    r.fail('member-denied', error.message);
  }

  try {
    const denied = await api(
      `/groups/${groupId}/members/${member.user.id}/checkins?page=1&pageSize=20`,
      { token: outsider.accessToken },
    );
    assert(
      denied.status === 403 ||
        denied.status === 404 ||
        denied.json.code === 'FORBIDDEN' ||
        denied.json.code === 'RESOURCE_NOT_FOUND',
      `outsider: ${JSON.stringify(denied.json)}`,
    );
    r.pass('outsider-denied', denied.json.code || String(denied.status));
  } catch (error) {
    r.fail('outsider-denied', error.message);
  }

  process.exit(r.print('M11-SLICE-01') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
