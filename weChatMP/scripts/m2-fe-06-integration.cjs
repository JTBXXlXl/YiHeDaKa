/**
 * M2-FE-06 模板中心本机接口联调。
 * 用法：node scripts/m2-fe-06-integration.cjs
 */
const {
  api,
  assert,
  login,
  uid,
  idem,
  isoIn,
  checkinRules,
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
    process.exit(r.print('M2-FE-06') ? 0 : 1);
  }

  let owner;
  let member;
  try {
    owner = await login(uid('fe06-owner'));
    member = await login(uid('fe06-member'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M2-FE-06') ? 0 : 1);
  }

  let categoryId = '';
  let groupId = '';
  try {
    const cats = await api('/template-categories', { token: owner.accessToken });
    assert(cats.status === 200 && okEnvelope(cats.json), `categories ${cats.status}`);
    const items = cats.json.data.items || cats.json.data || [];
    assert(Array.isArray(items) && items.length >= 1, 'categories empty');
    categoryId = items[0].id;
    r.pass('categories', items.map((c) => c.code).join(','));

    const group = await createGroup(
      owner.accessToken,
      {
        name: 'FE06模板联调圈',
        visibility: 'DISCOVERABLE',
        joinPolicy: 'APPROVAL',
        showMemberList: true,
      },
      idem('fe06-group'),
    );
    groupId = group.id;
    const apply = await api(`/groups/${groupId}/applications`, {
      method: 'POST',
      token: member.accessToken,
    });
    assert(apply.status === 200, `apply ${apply.status}`);
    const approve = await api(`/groups/${groupId}/applications/${apply.json.data.id}/approve`, {
      method: 'POST',
      token: owner.accessToken,
    });
    assert(approve.status === 200, `approve ${approve.status}`);
    r.pass('seed-group-member', groupId);
  } catch (error) {
    r.fail('setup', error.message);
    process.exit(r.print('M2-FE-06') ? 0 : 1);
  }

  let personalId = '';
  let groupTemplateId = '';
  const personalKey = idem('fe06-personal');
  try {
    const personalBody = {
      scope: 'PERSONAL',
      categoryId,
      activityType: 'CHECKIN',
      name: 'FE06个人模板',
      description: 'personal',
      titleTemplate: '每日阅读打卡',
      timezone: 'Asia/Shanghai',
      rules: checkinRules(),
    };
    const created = await api('/activity-templates', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': personalKey },
      body: personalBody,
    });
    assert(created.status === 201, `personal ${created.status} ${JSON.stringify(created.json)}`);
    personalId = created.json.data.id;
    r.pass('create-personal', personalId);

    const replay = await api('/activity-templates', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': personalKey },
      body: personalBody,
    });
    assert(replay.json.data.id === personalId, 'personal idempotent mismatch');
    r.pass('create-personal-idempotent', replay.json.data.id);

    const updated = await api(`/activity-templates/${personalId}/update`, {
      method: 'POST',
      token: owner.accessToken,
      body: { name: 'FE06个人模板-v2', description: 'edited' },
    });
    assert(updated.status === 200, `update ${updated.status} ${JSON.stringify(updated.json)}`);
    assert(updated.json.data.version >= 2 || updated.json.data.name.includes('v2'), 'version/name');
    r.pass('update-personal', `v=${updated.json.data.version}`);

    const officialDenied = await api('/activity-templates', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('fe06-official') },
      body: {
        scope: 'OFFICIAL',
        categoryId,
        activityType: 'CHECKIN',
        name: '伪造官方',
        titleTemplate: '官方标题',
        timezone: 'Asia/Shanghai',
        rules: checkinRules(),
      },
    });
    assert(
      officialDenied.status === 400 || officialDenied.status === 403,
      `official write expected 400/403 got ${officialDenied.status}`,
    );
    r.pass('forbid-official-write', officialDenied.json.code);

    const groupTpl = await api('/activity-templates', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('fe06-group-tpl') },
      body: {
        scope: 'GROUP',
        groupId,
        categoryId,
        activityType: 'CHECKIN',
        name: 'FE06圈子模板',
        titleTemplate: '圈子打卡',
        timezone: 'Asia/Shanghai',
        rules: checkinRules(),
      },
    });
    assert(groupTpl.status === 201, `group tpl ${groupTpl.status} ${JSON.stringify(groupTpl.json)}`);
    groupTemplateId = groupTpl.json.data.id;
    r.pass('create-group-template', groupTemplateId);

    const memberCreateDenied = await api('/activity-templates', {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('fe06-member-tpl') },
      body: {
        scope: 'GROUP',
        groupId,
        categoryId,
        activityType: 'CHECKIN',
        name: '成员越权模板',
        titleTemplate: '不可',
        timezone: 'Asia/Shanghai',
        rules: checkinRules(),
      },
    });
    assert(
      memberCreateDenied.status === 403 || memberCreateDenied.status === 404,
      `member create expected 403/404 got ${memberCreateDenied.status}`,
    );
    r.pass('forbid-member-group-write', memberCreateDenied.json.code);
  } catch (error) {
    r.fail('template-crud', error.message);
  }

  try {
    const list = await api('/activity-templates?page=1&pageSize=20&scope=PERSONAL', {
      token: owner.accessToken,
    });
    assert(list.status === 200, `list ${list.status}`);
    assert((list.json.data.items || []).some((item) => item.id === personalId), 'personal missing');
    r.pass('list-personal', `total=${list.json.data.total}`);

    const detail = await api(`/activity-templates/${personalId}`, { token: owner.accessToken });
    assert(detail.status === 200, `detail ${detail.status}`);
    r.pass('get-personal', detail.json.data.name);

    const fromTpl = await api(`/activity-templates/${personalId}/create-activity`, {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('fe06-from-tpl') },
      body: { title: '从模板创建的草稿', startAt: isoIn(1) },
    });
    assert(
      fromTpl.status === 201 || fromTpl.status === 200,
      `from tpl ${fromTpl.status} ${JSON.stringify(fromTpl.json)}`,
    );
    assert(fromTpl.json.data.status === 'DRAFT', `status=${fromTpl.json.data.status}`);
    r.pass('create-activity-from-template', fromTpl.json.data.id);

    const memberPersonalDraft = await api(`/activity-templates/${groupTemplateId}/create-activity`, {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('fe06-member-draft') },
      body: { title: '成员用圈模板个人草稿', startAt: isoIn(1) },
    });
    assert(
      memberPersonalDraft.status === 201 || memberPersonalDraft.status === 200,
      `member draft ${memberPersonalDraft.status} ${JSON.stringify(memberPersonalDraft.json)}`,
    );
    r.pass('member-create-personal-draft', memberPersonalDraft.json.data.id);

    const archive = await api(`/activity-templates/${personalId}/archive`, {
      method: 'POST',
      token: owner.accessToken,
    });
    assert(archive.status === 200, `archive ${archive.status} ${JSON.stringify(archive.json)}`);
    r.pass('archive-personal', archive.json.data.status);

    const listAfter = await api('/activity-templates?page=1&pageSize=20&scope=PERSONAL', {
      token: owner.accessToken,
    });
    assert(
      !(listAfter.json.data.items || []).some((item) => item.id === personalId),
      'archived still listed',
    );
    r.pass('list-hides-archived', `total=${listAfter.json.data.total}`);
  } catch (error) {
    r.fail('use-archive', error.message);
  }

  process.exit(r.print('M2-FE-06') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
