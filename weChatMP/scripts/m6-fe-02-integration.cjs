/**
 * M6-FE-02 催办本机 HTTP 联调（对齐 M6-PM-02 / M6-BE-03）。
 * 沙箱：API 配置 WECHAT_NOTIFICATION_MODE=sandbox + WECHAT_REMINDER_TEMPLATE_ID 时可得到 SENT 证据。
 */
const fs = require('node:fs');
const path = require('node:path');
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

function sandboxEvidencePath() {
  return (
    process.env.WECHAT_NOTIFICATION_SANDBOX_LOG ||
    path.join(__dirname, '..', '..', 'backend', 'storage', 'notification-sandbox', 'deliveries.ndjson')
  );
}

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M6-FE-02') ? 0 : 1);
  }

  let owner;
  let member;
  let other;
  try {
    owner = await login(uid('m6fe02-owner'));
    member = await login(uid('m6fe02-member'));
    other = await login(uid('m6fe02-other'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M6-FE-02') ? 0 : 1);
  }

  let groupId = '';
  let taskId = '';
  const templateId = process.env.WECHAT_REMINDER_TEMPLATE_ID || 'sandbox-tmpl-m6-dev';

  try {
    const marker = Date.now().toString(16).slice(-6);
    const group = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m6fe02-g') },
      body: {
        name: `M6FE02催办${marker}`,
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
    await api(`/groups/${groupId}/applications`, {
      method: 'POST',
      token: other.accessToken,
      body: {},
    });

    const task = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m6fe02-task') },
      body: {
        type: 'CHECKIN',
        title: '催办联调任务',
        groupId,
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        endAt: isoIn(14 * 24),
        rules: { ...checkinRules(), allowViewOthers: true, dailySubmissionLimit: 5 },
        openToMembers: true,
      },
    });
    assert(okEnvelope(task.json), `task: ${JSON.stringify(task.json)}`);
    taskId = task.json.data.id;
    await api(`/activities/${taskId}/publish`, { method: 'POST', token: owner.accessToken });
    r.pass('fixture', `task=${taskId}`);
  } catch (error) {
    r.fail('fixture', error.message);
    process.exit(r.print('M6-FE-02') ? 0 : 1);
  }

  try {
    const denied = await api(`/activities/${taskId}/nudge-candidates`, {
      token: member.accessToken,
    });
    assert(notFound(denied), `member candidates 404: ${JSON.stringify(denied.json)}`);
    r.pass('candidates-owner-only', 'member hidden');
  } catch (error) {
    r.fail('candidates-owner-only', error.message);
  }

  try {
    await api('/notifications/wechat-subscriptions', {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m6fe02-sub-m') },
      body: { templateId, grantStatus: 'ACCEPT' },
    });
    await api('/notifications/wechat-subscriptions', {
      method: 'POST',
      token: other.accessToken,
      headers: { 'Idempotency-Key': idem('m6fe02-sub-o') },
      body: { templateId, grantStatus: 'ACCEPT' },
    });
    r.pass('seed-subscriptions', templateId);
  } catch (error) {
    r.fail('seed-subscriptions', error.message);
  }

  try {
    const candidates = await api(`/activities/${taskId}/nudge-candidates?page=1&pageSize=50`, {
      token: owner.accessToken,
    });
    assert(okEnvelope(candidates.json), `candidates: ${JSON.stringify(candidates.json)}`);
    const data = candidates.json.data;
    assert(typeof data.sendableCount === 'number', 'sendableCount');
    assert(Array.isArray(data.items), 'items');
    const memberRow = data.items.find((row) => row.userId === member.user.id);
    assert(memberRow, 'member in incomplete list');
    r.pass(
      'candidates-incomplete',
      `total=${data.total} sendable=${data.sendableCount} memberCanSend=${memberRow.canSend}`,
    );
  } catch (error) {
    r.fail('candidates-incomplete', error.message);
  }

  try {
    const forbidden = await api(`/activities/${taskId}/nudges`, {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m6fe02-bad') },
      body: { mode: 'SINGLE', recipientId: other.user.id },
    });
    assert(notFound(forbidden), `member nudge 404: ${JSON.stringify(forbidden.json)}`);
    r.pass('nudge-owner-only', 'member rejected');
  } catch (error) {
    r.fail('nudge-owner-only', error.message);
  }

  try {
    const key = idem('m6fe02-single');
    const beforeEvidence = fs.existsSync(sandboxEvidencePath())
      ? fs.readFileSync(sandboxEvidencePath(), 'utf8')
      : '';
    const single = await api(`/activities/${taskId}/nudges`, {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': key },
      body: { mode: 'SINGLE', recipientId: member.user.id },
    });
    assert(okEnvelope(single.json), `single: ${JSON.stringify(single.json)}`);
    const batch = single.json.data;
    assert(batch.requestedCount >= 1, 'requested');
    const replay = await api(`/activities/${taskId}/nudges`, {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': key },
      body: { mode: 'SINGLE', recipientId: member.user.id },
    });
    assert(okEnvelope(replay.json), `replay: ${JSON.stringify(replay.json)}`);
    assert(replay.json.data.id === batch.id, 'idempotent batch id');

    const details = batch.details || [];
    const first = Array.isArray(details) ? details[0] : null;
    if (Number(batch.sentCount) >= 1 || first?.status === 'SENT') {
      r.pass(
        'nudge-single-sandbox',
        `sent=${batch.sentCount} skipped=${batch.skippedCount} failed=${batch.failedCount}`,
      );
      const afterEvidence = fs.existsSync(sandboxEvidencePath())
        ? fs.readFileSync(sandboxEvidencePath(), 'utf8')
        : '';
      if (afterEvidence.length > beforeEvidence.length) {
        r.pass('sandbox-evidence-appended', sandboxEvidencePath());
      } else {
        r.softFail(
          'sandbox-evidence-appended',
          'SENT but evidence file not grown — check API WECHAT_NOTIFICATION_MODE=sandbox restart',
        );
      }
    } else if (
      String(first?.reason || '').includes('TEMPLATE') ||
      Number(batch.skippedCount) >= 1
    ) {
      r.softFail(
        'nudge-single-sandbox',
        `no SENT (reason=${first?.reason}) — set sandbox mode + template and restart API`,
      );
    } else {
      r.fail('nudge-single-sandbox', JSON.stringify(batch));
    }
  } catch (error) {
    r.fail('nudge-single-sandbox', error.message);
  }

  try {
    const list = await api(`/activities/${taskId}/nudges?page=1&pageSize=10`, {
      token: owner.accessToken,
    });
    assert(okEnvelope(list.json), `list: ${JSON.stringify(list.json)}`);
    const items = list.json.data.items || list.json.data;
    assert(Array.isArray(items) && items.length >= 1, 'has batches');
    r.pass('nudge-list', `batches=${items.length}`);
  } catch (error) {
    r.fail('nudge-list', error.message);
  }

  process.exit(r.print('M6-FE-02') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
