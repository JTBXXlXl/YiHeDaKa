/**
 * M2-FE-03 活动本机接口联调。
 * 用法：node scripts/m2-fe-03-integration.cjs
 */
const {
  api,
  assert,
  login,
  uid,
  idem,
  isoIn,
  checkinRules,
  signinRules,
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
    process.exit(r.print('M2-FE-03') ? 0 : 1);
  }

  let owner;
  let outsider;
  try {
    owner = await login(uid('fe03-owner'));
    outsider = await login(uid('fe03-out'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M2-FE-03') ? 0 : 1);
  }

  let groupId = '';
  try {
    const group = await createGroup(
      owner.accessToken,
      {
        name: 'FE03活动联调圈',
        visibility: 'PRIVATE',
        joinPolicy: 'DIRECT',
        showMemberList: true,
      },
      idem('fe03-group'),
    );
    groupId = group.id;
    r.pass('create-group', groupId);
  } catch (error) {
    r.fail('create-group', error.message);
  }

  let checkinId = '';
  let signinId = '';
  const createKey = idem('fe03-checkin');
  try {
    const checkinBody = {
      type: 'CHECKIN',
      title: 'FE03打卡草稿',
      description: 'checkin',
      timezone: 'Asia/Shanghai',
      startAt: isoIn(1),
      endAt: isoIn(24 * 7),
      rules: checkinRules(),
    };
    const created = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': createKey },
      body: checkinBody,
    });
    assert(created.status === 201, `create checkin ${created.status} ${JSON.stringify(created.json)}`);
    assert(created.json.data.status === 'DRAFT', `status=${created.json.data.status}`);
    checkinId = created.json.data.id;
    r.pass('create-checkin-draft', checkinId);

    const replay = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': createKey },
      body: checkinBody,
    });
    assert(replay.status === 201 || replay.status === 200, `idempotent ${replay.status}`);
    assert(replay.json.data.id === checkinId, 'idempotent id mismatch');
    r.pass('create-idempotent', replay.json.data.id);

    const conflict = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': createKey },
      body: { ...checkinBody, title: '同键异标题' },
    });
    assert(conflict.status === 409, `conflict expected 409 got ${conflict.status}`);
    r.pass('create-idempotent-conflict', conflict.json.code);

    const signin = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('fe03-signin') },
      body: {
        type: 'SIGNIN',
        title: 'FE03签到草稿',
        timezone: 'Asia/Shanghai',
        startAt: isoIn(1),
        rules: signinRules(),
      },
    });
    assert(signin.status === 201, `signin ${signin.status} ${JSON.stringify(signin.json)}`);
    signinId = signin.json.data.id;
    r.pass('create-signin-draft', signinId);

    const groupDraft = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('fe03-group-act') },
      body: {
        type: 'CHECKIN',
        title: 'FE03圈子活动草稿',
        groupId,
        timezone: 'Asia/Shanghai',
        startAt: isoIn(1),
        rules: checkinRules(),
      },
    });
    assert(groupDraft.status === 201, `group draft ${groupDraft.status} ${JSON.stringify(groupDraft.json)}`);
    r.pass('create-group-draft', groupDraft.json.data.id);
  } catch (error) {
    r.fail('create-activities', error.message);
  }

  try {
    const updated = await api(`/activities/${checkinId}/update`, {
      method: 'POST',
      token: owner.accessToken,
      body: {
        title: 'FE03打卡草稿-已改',
        description: 'updated',
        timezone: 'Asia/Shanghai',
        startAt: isoIn(2),
        endAt: isoIn(24 * 14),
        rules: checkinRules(),
      },
    });
    assert(updated.status === 200, `update ${updated.status} ${JSON.stringify(updated.json)}`);
    assert(updated.json.data.title.includes('已改'), `title=${updated.json.data.title}`);
    r.pass('update-draft', updated.json.data.title);

    const listDraft = await api('/activities?page=1&pageSize=20&status=DRAFT', {
      token: owner.accessToken,
    });
    assert(listDraft.status === 200, `list draft ${listDraft.status}`);
    assert(
      (listDraft.json.data.items || []).some((item) => item.id === checkinId),
      'draft missing in list',
    );
    r.pass('list-draft', `total=${listDraft.json.data.total}`);
  } catch (error) {
    r.fail('update-list', error.message);
  }

  try {
    const publish = await api(`/activities/${checkinId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
    });
    assert(publish.status === 200, `publish ${publish.status} ${JSON.stringify(publish.json)}`);
    assert(publish.json.data.status === 'PUBLISHED', `status=${publish.json.data.status}`);
    r.pass('publish', publish.json.data.status);

    const publishAgain = await api(`/activities/${checkinId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
    });
    assert(publishAgain.status === 200, `repeat publish ${publishAgain.status}`);
    r.pass('publish-idempotent', publishAgain.json.data.status);

    const detail = await api(`/activities/${checkinId}`, { token: owner.accessToken });
    assert(detail.status === 200 && okEnvelope(detail.json), `detail ${detail.status}`);
    assert(detail.json.data.capabilities?.canManage === true, 'owner canManage');
    r.pass('detail-capabilities', JSON.stringify(detail.json.data.capabilities));

    const outsiderDetail = await api(`/activities/${checkinId}`, { token: outsider.accessToken });
    assert(
      outsiderDetail.status === 200 || outsiderDetail.status === 404,
      `outsider detail ${outsiderDetail.status}`,
    );
    if (outsiderDetail.status === 200) {
      assert(
        outsiderDetail.json.data.capabilities?.canManage !== true,
        'outsider must not manage',
      );
    }
    r.pass('outsider-detail', String(outsiderDetail.status));

    const end = await api(`/activities/${checkinId}/end`, {
      method: 'POST',
      token: owner.accessToken,
    });
    assert(end.status === 200, `end ${end.status} ${JSON.stringify(end.json)}`);
    assert(end.json.data.status === 'ENDED', `status=${end.json.data.status}`);
    r.pass('end', end.json.data.status);

    const archive = await api(`/activities/${checkinId}/archive`, {
      method: 'POST',
      token: owner.accessToken,
    });
    assert(archive.status === 200, `archive ${archive.status} ${JSON.stringify(archive.json)}`);
    assert(archive.json.data.status === 'ARCHIVED', `status=${archive.json.data.status}`);
    r.pass('archive', archive.json.data.status);

    const forbidden = await api(`/activities/${signinId}/publish`, {
      method: 'POST',
      token: outsider.accessToken,
    });
    assert(
      forbidden.status === 403 || forbidden.status === 404,
      `outsider publish expected 403/404 got ${forbidden.status}`,
    );
    r.pass('forbid-outsider-publish', forbidden.json.code);
  } catch (error) {
    r.fail('lifecycle', error.message);
  }

  process.exit(r.print('M2-FE-03') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
