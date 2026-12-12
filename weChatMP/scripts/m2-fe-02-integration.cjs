/**
 * M2-FE-02 圈子管理本机接口联调。
 * 用法：node scripts/m2-fe-02-integration.cjs
 */
const {
  api,
  assert,
  login,
  uid,
  idem,
  createReporter,
  ensureHealth,
  createGroup,
} = require('./lib/m2-integration-common.cjs');

async function main() {
  const r = createReporter();
  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M2-FE-02') ? 0 : 1);
  }

  let owner;
  let member;
  let adminCand;
  try {
    owner = await login(uid('fe02-owner'));
    member = await login(uid('fe02-member'));
    adminCand = await login(uid('fe02-admin'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M2-FE-02') ? 0 : 1);
  }

  let groupId = '';
  try {
    const group = await createGroup(
      owner.accessToken,
      {
        name: 'FE02管理联调圈',
        description: 'M2-FE-02',
        visibility: 'DISCOVERABLE',
        joinPolicy: 'APPROVAL',
        showMemberList: true,
      },
      idem('fe02-group'),
    );
    groupId = group.id;
    r.pass('create-group', groupId);

    for (const [label, session] of [
      ['member', member],
      ['adminCand', adminCand],
    ]) {
      const apply = await api(`/groups/${groupId}/applications`, {
        method: 'POST',
        token: session.accessToken,
      });
      assert(apply.status === 200, `${label} apply ${apply.status} ${JSON.stringify(apply.json)}`);
      const approve = await api(`/groups/${groupId}/applications/${apply.json.data.id}/approve`, {
        method: 'POST',
        token: owner.accessToken,
      });
      assert(approve.status === 200, `${label} approve ${approve.status}`);
    }
    r.pass('seed-members', 'member+adminCand approved');
  } catch (error) {
    r.fail('setup-group', error.message);
    process.exit(r.print('M2-FE-02') ? 0 : 1);
  }

  try {
    const promote = await api(`/groups/${groupId}/admins/${adminCand.user.id}`, {
      method: 'PUT',
      token: owner.accessToken,
    });
    assert(promote.status === 200, `promote ${promote.status} ${JSON.stringify(promote.json)}`);
    assert(promote.json.data.role === 'ADMIN', `role=${promote.json.data.role}`);
    r.pass('promote-admin', promote.json.data.role);

    const promoteAgain = await api(`/groups/${groupId}/admins/${adminCand.user.id}`, {
      method: 'PUT',
      token: owner.accessToken,
    });
    assert(promoteAgain.status === 200, `repeat promote ${promoteAgain.status}`);
    r.pass('promote-idempotent', promoteAgain.json.data.role);

    const demote = await api(`/groups/${groupId}/admins/${adminCand.user.id}`, {
      method: 'DELETE',
      token: owner.accessToken,
    });
    assert(demote.status === 200, `demote ${demote.status}`);
    assert(demote.json.data.role === 'MEMBER', `demote role=${demote.json.data.role}`);
    r.pass('demote-admin', demote.json.data.role);
  } catch (error) {
    r.fail('admin-flow', error.message);
  }

  try {
    const disable = await api(`/groups/${groupId}/members/${member.user.id}/disable`, {
      method: 'POST',
      token: owner.accessToken,
      body: { reason: '联调禁用验证' },
    });
    assert(disable.status === 200, `disable ${disable.status} ${JSON.stringify(disable.json)}`);
    assert(disable.json.data.memberStatus === 'DISABLED', `status=${disable.json.data.memberStatus}`);
    r.pass('disable-member', disable.json.data.memberStatus);

    const membersActive = await api(`/groups/${groupId}/members?page=1&pageSize=20`, {
      token: owner.accessToken,
    });
    assert(membersActive.status === 200, `members ${membersActive.status}`);
    const stillListed = (membersActive.json.data.items || []).some(
      (item) => item.userId === member.user.id,
    );
    assert(!stillListed, 'disabled member should not appear in ACTIVE members list');
    r.pass('members-active-only', 'disabled hidden from members');

    const logs = await api(`/groups/${groupId}/management-logs?page=1&pageSize=20`, {
      token: owner.accessToken,
    });
    assert(logs.status === 200, `logs ${logs.status}`);
    assert(
      (logs.json.data.items || []).some((item) => item.action === 'MEMBER_DISABLED'),
      `expected MEMBER_DISABLED log, got ${JSON.stringify((logs.json.data.items || []).map((i) => i.action))}`,
    );
    r.pass('management-logs', `total=${logs.json.data.total}`);

    const enable = await api(`/groups/${groupId}/members/${member.user.id}/enable`, {
      method: 'POST',
      token: owner.accessToken,
      body: { reason: '联调恢复' },
    });
    assert(enable.status === 200, `enable ${enable.status} ${JSON.stringify(enable.json)}`);
    assert(enable.json.data.memberStatus === 'ACTIVE', `status=${enable.json.data.memberStatus}`);
    r.pass('enable-member', enable.json.data.memberStatus);
  } catch (error) {
    r.fail('disable-enable', error.message);
  }

  try {
    const forbid = await api(`/groups/${groupId}/members/${owner.user.id}/disable`, {
      method: 'POST',
      token: adminCand.accessToken,
      body: { reason: '越权尝试' },
    });
    assert(forbid.status === 403 || forbid.status === 404, `forbid expected 403/404 got ${forbid.status}`);
    r.pass('forbid-disable-owner', forbid.json.code);

    const leave = await api(`/groups/${groupId}/leave`, {
      method: 'POST',
      token: member.accessToken,
    });
    assert(leave.status === 200, `leave ${leave.status} ${JSON.stringify(leave.json)}`);
    r.pass('member-leave', leave.json.data.memberStatus || leave.json.data.groupStatus || 'ok');

    const transfer = await api(`/groups/${groupId}/transfer-owner`, {
      method: 'POST',
      token: owner.accessToken,
      body: { targetUserId: adminCand.user.id, confirm: true },
    });
    assert(transfer.status === 200, `transfer ${transfer.status} ${JSON.stringify(transfer.json)}`);
    assert(transfer.json.data.ownerId === adminCand.user.id, `ownerId=${transfer.json.data.ownerId}`);
    r.pass('transfer-owner', transfer.json.data.ownerId);

    const dissolve = await api(`/groups/${groupId}/dissolve`, {
      method: 'POST',
      token: adminCand.accessToken,
      body: { confirm: true },
    });
    assert(dissolve.status === 200, `dissolve ${dissolve.status} ${JSON.stringify(dissolve.json)}`);
    assert(
      dissolve.json.data.groupStatus === 'DISSOLVED',
      `groupStatus=${dissolve.json.data.groupStatus}`,
    );
    r.pass('dissolve', dissolve.json.data.groupStatus);

    const dissolveAgain = await api(`/groups/${groupId}/dissolve`, {
      method: 'POST',
      token: adminCand.accessToken,
      body: { confirm: true },
    });
    assert(dissolveAgain.status === 200, `repeat dissolve ${dissolveAgain.status}`);
    r.pass('dissolve-idempotent', dissolveAgain.json.data.groupStatus);
  } catch (error) {
    r.fail('leave-transfer-dissolve', error.message);
  }

  process.exit(r.print('M2-FE-02') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
