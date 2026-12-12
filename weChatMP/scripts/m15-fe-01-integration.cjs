/**
 * M15-FE-01 提醒设置本机 HTTP 联调（对齐 M15-BE-01 Self Test）。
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
    process.exit(r.print('M15-FE-01') ? 0 : 1);
  }

  let owner;
  let member;
  try {
    owner = await login(uid('m15fe01-owner'));
    member = await login(uid('m15fe01-member'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M15-FE-01') ? 0 : 1);
  }

  let groupId = '';
  let taskId = '';

  try {
    const marker = Date.now().toString(16).slice(-6);
    const group = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m15fe01-g') },
      body: {
        name: `M15FE01提醒${marker}`,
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
      headers: { 'Idempotency-Key': idem('m15fe01-task') },
      body: {
        type: 'CHECKIN',
        title: '提醒设置任务',
        groupId,
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        endAt: isoIn(30 * 24),
        rules: {
          ...checkinRules(),
          dailyStartTime: '09:00',
          dailyEndTime: '21:00',
        },
      },
    });
    assert(okEnvelope(task.json), `task: ${JSON.stringify(task.json)}`);
    taskId = task.json.data.id;
    await api(`/activities/${taskId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
    });
    r.pass('fixture', `group=${groupId} task=${taskId}`);
  } catch (error) {
    r.fail('fixture', error.message);
    process.exit(r.print('M15-FE-01') ? 0 : 1);
  }

  try {
    const defaults = await api(`/activities/${taskId}/reminder-settings`, {
      token: owner.accessToken,
    });
    assert(okEnvelope(defaults.json), `defaults: ${JSON.stringify(defaults.json)}`);
    assert(defaults.json.data.systemPushEnabled === false, 'system default off');
    assert(defaults.json.data.incompleteReminderEnabled === false, 'incomplete default off');
    r.pass('settings-default', 'both false');
  } catch (error) {
    r.fail('settings-default', error.message);
  }

  try {
    const denied = await api(`/activities/${taskId}/reminder-settings`, {
      method: 'POST',
      token: member.accessToken,
      body: { systemPushEnabled: true, incompleteReminderEnabled: true },
    });
    assert(
      denied.status === 404 || denied.json?.code === 'RESOURCE_NOT_FOUND',
      `member write should hide: ${JSON.stringify(denied.json)}`,
    );
    r.pass('settings-owner-only', 'member cannot write');
  } catch (error) {
    r.fail('settings-owner-only', error.message);
  }

  try {
    const updated = await api(`/activities/${taskId}/reminder-settings`, {
      method: 'POST',
      token: owner.accessToken,
      body: { systemPushEnabled: false, incompleteReminderEnabled: true },
    });
    assert(okEnvelope(updated.json), `update: ${JSON.stringify(updated.json)}`);
    assert(updated.json.data.incompleteReminderEnabled === true, 'incomplete on');
    assert(updated.json.data.systemPushEnabled === false, 'system stays off');

    const read = await api(`/activities/${taskId}/reminder-settings`, {
      token: owner.accessToken,
    });
    assert(okEnvelope(read.json), `readback: ${JSON.stringify(read.json)}`);
    assert(read.json.data.incompleteReminderEnabled === true, 'readback incomplete');
    r.pass('settings-update', 'immediate');
  } catch (error) {
    r.fail('settings-update', error.message);
  }

  const templateId = `tmpl-m15-${Date.now().toString(16).slice(-8)}`;
  const subKey = idem('m15fe01-sub');

  try {
    const sub = await api('/notifications/wechat-subscriptions', {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': subKey },
      body: { templateId, grantStatus: 'ACCEPT' },
    });
    assert(okEnvelope(sub.json), `subscribe: ${JSON.stringify(sub.json)}`);
    assert(sub.json.data.grantStatus === 'ACCEPT', 'grant accept');
    assert(Number(sub.json.data.availableCount) >= 1, 'quota +1');

    const again = await api('/notifications/wechat-subscriptions', {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': subKey },
      body: { templateId, grantStatus: 'ACCEPT' },
    });
    assert(okEnvelope(again.json), `subscribe idem: ${JSON.stringify(again.json)}`);
    assert(
      Number(again.json.data.availableCount) === Number(sub.json.data.availableCount),
      'idempotent count',
    );
    r.pass('subscription-report', `count=${sub.json.data.availableCount}`);
  } catch (error) {
    r.fail('subscription-report', error.message);
  }

  try {
    const me = await api('/me/reminders', { token: member.accessToken });
    assert(okEnvelope(me.json), `me: ${JSON.stringify(me.json)}`);
    assert(me.json.data.incompleteOptOut === false, 'optOut default');
    assert(Array.isArray(me.json.data.subscriptions), 'subscriptions array');
    r.pass('me-reminders', `subs=${me.json.data.subscriptions.length}`);
  } catch (error) {
    r.fail('me-reminders', error.message);
  }

  try {
    const opted = await api('/me/reminder-preferences', {
      method: 'POST',
      token: member.accessToken,
      body: { incompleteOptOut: true },
    });
    assert(okEnvelope(opted.json), `optOut: ${JSON.stringify(opted.json)}`);
    assert(opted.json.data.incompleteOptOut === true, 'optOut true');

    const restored = await api('/me/reminder-preferences', {
      method: 'POST',
      token: member.accessToken,
      body: { incompleteOptOut: false },
    });
    assert(okEnvelope(restored.json), `restore: ${JSON.stringify(restored.json)}`);
    assert(restored.json.data.incompleteOptOut === false, 'optOut restored');
    r.pass('preference-opt-out', 'immediate');
  } catch (error) {
    r.fail('preference-opt-out', error.message);
  }

  try {
    const reject = await api('/notifications/wechat-subscriptions', {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m15fe01-rej') },
      body: { templateId: `${templateId}-r`, grantStatus: 'REJECT' },
    });
    assert(okEnvelope(reject.json), `reject: ${JSON.stringify(reject.json)}`);
    assert(reject.json.data.grantStatus === 'REJECT', 'reject status');
    r.pass('subscription-reject', 'recorded');
  } catch (error) {
    r.fail('subscription-reject', error.message);
  }

  process.exit(r.print('M15-FE-01') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
