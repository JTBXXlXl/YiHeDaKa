/**
 * M2-FE-04 邀请本机接口联调（含载体；URL Link 本机延期为 soft）。
 * 用法：node scripts/m2-fe-04-integration.cjs
 */
const {
  BASE,
  api,
  assert,
  login,
  uid,
  idem,
  createReporter,
  ensureHealth,
  createGroup,
  okEnvelope,
} = require('./lib/m2-integration-common.cjs');

async function main() {
  const r = createReporter();
  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M2-FE-04') ? 0 : 1);
  }

  let owner;
  let joiner;
  let outsider;
  try {
    owner = await login(uid('fe04-owner'));
    joiner = await login(uid('fe04-join'));
    outsider = await login(uid('fe04-out'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M2-FE-04') ? 0 : 1);
  }

  let groupId = '';
  let inviteId = '';
  let inviteCode = '';
  try {
    const group = await createGroup(
      owner.accessToken,
      {
        name: 'FE04邀请联调圈',
        visibility: 'PRIVATE',
        joinPolicy: 'DIRECT',
        showMemberList: true,
      },
      idem('fe04-group'),
    );
    groupId = group.id;
    r.pass('create-group', groupId);

    const invite = await api('/invites', {
      method: 'POST',
      token: owner.accessToken,
      body: { targetType: 'GROUP', targetId: groupId, maxUses: 20 },
    });
    assert(invite.status === 201, `create invite ${invite.status} ${JSON.stringify(invite.json)}`);
    inviteId = invite.json.data.id;
    inviteCode = invite.json.data.code;
    assert(typeof inviteCode === 'string' && inviteCode.length === 43, `code len=${inviteCode?.length}`);
    r.pass('create-invite', inviteId);

    const forbidden = await api('/invites', {
      method: 'POST',
      token: outsider.accessToken,
      body: { targetType: 'GROUP', targetId: groupId, maxUses: 5 },
    });
    assert(
      forbidden.status === 403 || forbidden.status === 404,
      `outsider create expected 403/404 got ${forbidden.status}`,
    );
    r.pass('forbid-outsider-create', forbidden.json.code);
  } catch (error) {
    r.fail('setup-invite', error.message);
    process.exit(r.print('M2-FE-04') ? 0 : 1);
  }

  try {
    const resolved = await api('/invites/resolve', {
      method: 'POST',
      token: joiner.accessToken,
      body: { code: inviteCode },
    });
    assert(resolved.status === 200, `resolve ${resolved.status} ${JSON.stringify(resolved.json)}`);
    assert(resolved.json.data.status === 'ACTIVE', `status=${resolved.json.data.status}`);
    r.pass('resolve', resolved.json.data.status);

    const joinBody = await api('/invites/join', {
      method: 'POST',
      token: joiner.accessToken,
      body: { code: inviteCode },
    });
    assert(joinBody.status === 200, `join ${joinBody.status} ${JSON.stringify(joinBody.json)}`);
    r.pass('join-direct', joinBody.json.data.status || 'ok');

    const joinAgain = await api('/invites/join', {
      method: 'POST',
      token: joiner.accessToken,
      body: { code: inviteCode },
    });
    assert(joinAgain.status === 200 || joinAgain.status === 409, `repeat join ${joinAgain.status}`);
    r.pass('join-idempotent', `${joinAgain.status}:${joinAgain.json.code || joinAgain.json.data?.status}`);
  } catch (error) {
    r.fail('resolve-join', error.message);
  }

  try {
    const card = await api(`/invites/${inviteId}/carriers/card`, {
      method: 'POST',
      token: owner.accessToken,
      body: { code: inviteCode, channelCode: 'fe04_card' },
    });
    assert(card.status === 200 && okEnvelope(card.json), `card ${card.status} ${JSON.stringify(card.json)}`);
    assert(String(card.json.data.path || '').includes('pages/invite/index'), `path=${card.json.data.path}`);
    r.pass('carrier-card', card.json.data.path);

    const link = await api(`/invites/${inviteId}/carriers/url-link`, {
      method: 'POST',
      token: owner.accessToken,
      body: { code: inviteCode, channelCode: 'fe04_link' },
    });
    if (link.status === 200 && okEnvelope(link.json) && link.json.data.urlLink) {
      r.pass('carrier-urlLink', String(link.json.data.urlLink).slice(0, 48));
    } else {
      r.softFail(
        'carrier-urlLink',
        `deferred locally: ${link.status} ${link.json.code} ${link.json.message || ''}`,
      );
    }

    const mini = await api(`/invites/${inviteId}/carriers/mini-code`, {
      method: 'POST',
      token: owner.accessToken,
      body: { code: inviteCode, channelCode: 'fe04_mini' },
    });
    assert(mini.status === 200 && okEnvelope(mini.json), `mini ${mini.status} ${JSON.stringify(mini.json)}`);
    assert(mini.json.data.assetPath, 'mini assetPath missing');
    r.pass('carrier-miniCode', mini.json.data.assetPath);

    // resolve-scene / join-scene need scene from mini-code binding — covered after poster in FE-05;
    // here verify revoke path on a fresh invite so joiners keep membership.
    const tempInvite = await api('/invites', {
      method: 'POST',
      token: owner.accessToken,
      body: { targetType: 'GROUP', targetId: groupId, maxUses: 3 },
    });
    const revoke = await api(`/invites/${tempInvite.json.data.id}/revoke`, {
      method: 'POST',
      token: owner.accessToken,
    });
    assert(revoke.status === 200, `revoke ${revoke.status} ${JSON.stringify(revoke.json)}`);
    r.pass('revoke', revoke.json.data.status || 'ok');

    const resolveRevoked = await api('/invites/resolve', {
      method: 'POST',
      token: outsider.accessToken,
      body: { code: tempInvite.json.data.code },
    });
    assert(
      resolveRevoked.status === 200 || resolveRevoked.status === 409,
      `resolve revoked ${resolveRevoked.status}`,
    );
    r.pass(
      'resolve-revoked',
      `${resolveRevoked.status}:${resolveRevoked.json.data?.status || resolveRevoked.json.code}`,
    );
  } catch (error) {
    r.fail('carriers-revoke', error.message);
  }

  // silence unused BASE lint-like noise in some runners
  void BASE;
  process.exit(r.print('M2-FE-04') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
