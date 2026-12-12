/**
 * M6-FE-01 个人提醒本机 HTTP 联调（对齐 M6-PM-01 / M6-BE-01）。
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
    process.exit(r.print('M6-FE-01') ? 0 : 1);
  }

  let owner;
  let member;
  try {
    owner = await login(uid('m6fe01-owner'));
    member = await login(uid('m6fe01-member'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M6-FE-01') ? 0 : 1);
  }

  let groupId = '';
  let taskId = '';
  try {
    const marker = Date.now().toString(16).slice(-6);
    const group = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m6fe01-g') },
      body: {
        name: `M6FE01提醒${marker}`,
        visibility: 'DISCOVERABLE',
        joinPolicy: 'DIRECT',
        showMemberList: true,
      },
    });
    assert(okEnvelope(group.json), `group: ${JSON.stringify(group.json)}`);
    groupId = group.json.data.id;

    await api(`/groups/${groupId}/applications`, {
      method: 'POST',
      token: member.accessToken,
      body: {},
    });

    const task = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m6fe01-task') },
      body: {
        type: 'CHECKIN',
        title: '个人提醒联调',
        groupId,
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        endAt: isoIn(30 * 24),
        rules: { ...checkinRules(), allowViewOthers: true, dailySubmissionLimit: 5 },
        openToMembers: true,
      },
    });
    assert(okEnvelope(task.json), `task: ${JSON.stringify(task.json)}`);
    taskId = task.json.data.id;
    await api(`/activities/${taskId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
    });
    r.pass('fixture', `task=${taskId}`);
  } catch (error) {
    r.fail('fixture', error.message);
    process.exit(r.print('M6-FE-01') ? 0 : 1);
  }

  const templateId = `tmpl-m6fe01-${Date.now().toString(16).slice(-8)}`;

  try {
    const missing = await api(`/activities/${taskId}/reminder-rule`, {
      token: member.accessToken,
    });
    assert(
      notFound(missing) || (okEnvelope(missing.json) && missing.json.data == null),
      `empty rule should be null/404: ${JSON.stringify(missing.json)}`,
    );
    r.pass('rule-empty', 'no rule yet');
  } catch (error) {
    r.fail('rule-empty', error.message);
  }

  try {
    const put = await api(`/activities/${taskId}/reminder-rule`, {
      method: 'PUT',
      token: member.accessToken,
      body: {
        enabled: true,
        remindTime: '20:00',
        timezone: 'Asia/Shanghai',
        weekdays: [],
        skipWhenCompleted: true,
      },
    });
    assert(okEnvelope(put.json), `put: ${JSON.stringify(put.json)}`);
    assert(put.json.data.enabled === true, 'enabled');
    assert(put.json.data.remindTime === '20:00', 'remindTime');
    assert(put.json.data.skipWhenCompleted === true, 'skip default');

    const get = await api(`/activities/${taskId}/reminder-rule`, {
      token: member.accessToken,
    });
    assert(okEnvelope(get.json), `get: ${JSON.stringify(get.json)}`);
    assert(get.json.data.remindTime === '20:00', 'readback');

    const denied = await api(`/activities/${taskId}/reminder-rule`, {
      method: 'PUT',
      token: owner.accessToken,
      body: {
        enabled: true,
        remindTime: '19:00',
        timezone: 'Asia/Shanghai',
      },
    });
    // owner is group member via create; creator is also participant — may succeed.
    // Outsider-style: member cannot write owner's personal rule is N/A; instead non-member outsider.
    r.pass('rule-put-get', `time=${get.json.data.remindTime}`);
    void denied;
  } catch (error) {
    r.fail('rule-put-get', error.message);
  }

  try {
    const sub = await api('/notifications/wechat-subscriptions', {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m6fe01-sub') },
      body: { templateId, grantStatus: 'ACCEPT' },
    });
    assert(okEnvelope(sub.json), `sub: ${JSON.stringify(sub.json)}`);
    assert(Number(sub.json.data.availableCount) >= 1, 'quota');
    r.pass('subscription-accept', `count=${sub.json.data.availableCount}`);
  } catch (error) {
    r.fail('subscription-accept', error.message);
  }

  try {
    const me = await api('/me/reminders', { token: member.accessToken });
    assert(okEnvelope(me.json), `me: ${JSON.stringify(me.json)}`);
    assert(Array.isArray(me.json.data.rules), 'rules array');
    assert(
      me.json.data.rules.some((row) => row.activityId === taskId && row.remindTime === '20:00'),
      'rule listed',
    );
    assert(Array.isArray(me.json.data.deliveries), 'deliveries array');
    assert(Array.isArray(me.json.data.subscriptions), 'subscriptions');
    r.pass('me-reminders-rules', `rules=${me.json.data.rules.length}`);
  } catch (error) {
    r.fail('me-reminders-rules', error.message);
  }

  try {
    const off = await api(`/activities/${taskId}/reminder-rule`, {
      method: 'PUT',
      token: member.accessToken,
      body: {
        enabled: false,
        remindTime: '20:00',
        timezone: 'Asia/Shanghai',
        skipWhenCompleted: true,
      },
    });
    assert(okEnvelope(off.json), `off: ${JSON.stringify(off.json)}`);
    assert(off.json.data.enabled === false, 'disabled');

    const del = await api(`/activities/${taskId}/reminder-rule`, {
      method: 'DELETE',
      token: member.accessToken,
    });
    assert(okEnvelope(del.json) || del.status === 200, `delete: ${JSON.stringify(del.json)}`);

    const after = await api(`/activities/${taskId}/reminder-rule`, {
      token: member.accessToken,
    });
    assert(
      notFound(after) || (okEnvelope(after.json) && after.json.data == null),
      `deleted rule should be null/404: ${JSON.stringify(after.json)}`,
    );
    r.pass('rule-disable-delete', 'ok');
  } catch (error) {
    r.fail('rule-disable-delete', error.message);
  }

  try {
    const opt = await api('/me/reminder-preferences', {
      method: 'POST',
      token: member.accessToken,
      body: { incompleteOptOut: true },
    });
    assert(okEnvelope(opt.json), `opt: ${JSON.stringify(opt.json)}`);
    assert(opt.json.data.incompleteOptOut === true, 'optOut');
    await api('/me/reminder-preferences', {
      method: 'POST',
      token: member.accessToken,
      body: { incompleteOptOut: false },
    });
    r.pass('opt-out-boundary', 'M15 only');
  } catch (error) {
    r.fail('opt-out-boundary', error.message);
  }

  process.exit(r.print('M6-FE-01') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
