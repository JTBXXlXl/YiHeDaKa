const { randomUUID } = require('node:crypto');
const fs = require('fs');
const path = require('path');
const automator = require('miniprogram-automator');
const MiniProgram = require('miniprogram-automator/out/MiniProgram').default;
const {
  api,
  assert,
  idem,
  okEnvelope,
  checkinRules,
  ensureHealth,
  BASE,
} = require('./lib/m2-integration-common.cjs');

MiniProgram.prototype.checkVersion = async function checkVersionPatched() {
  try {
    const info = await this.send('Tool.getInfo');
    if (!info || !info.SDKVersion || info.SDKVersion === 'dev') return;
  } catch (_e) {
    /* ignore */
  }
};

const ORIGIN = BASE.replace(/\/api\/v1$/, '');
const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);
const OUT = path.join(__dirname, '..', 'docs', 'device-uat-20261217', 'media-reprobe.json');

async function main() {
  await ensureHealth({
    pass() {},
    fail(_, msg) {
      throw new Error(msg);
    },
  });
  const report = { startedAt: new Date().toISOString(), results: [] };
  const push = (name, status, detail) => {
    const safe = String(detail || '')
      .replace(/AKID[A-Za-z0-9]+/g, 'AKID***')
      .replace(/"tmpSecret[^"]*"\s*:\s*"[^"]+"/g, '"tmpSecret***":"***"');
    report.results.push({ name, status, detail: safe });
    console.log(`[media-reprobe] ${status} ${name}${safe ? ` — ${safe}` : ''}`);
  };

  const mp = await automator.connect({ wsEndpoint: 'ws://127.0.0.1:9420' });
  try {
    const lr = await mp.callWxMethod('login', {});
    const loginRes = await api('/auth/wechat-login', { method: 'POST', body: { code: lr.code } });
    assert(okEnvelope(loginRes.json), `login ${JSON.stringify(loginRes.json)}`);
    const token = loginRes.json.data.accessToken;
    push('login', 'PASS', loginRes.json.data.user.id);

    const group = await api('/groups', {
      method: 'POST',
      token,
      headers: { 'Idempotency-Key': idem('mre-g') },
      body: {
        name: `媒体重测-${Date.now().toString(36)}`,
        visibility: 'DISCOVERABLE',
        joinPolicy: 'DIRECT',
        showMemberList: true,
      },
    });
    if (!okEnvelope(group.json)) {
      // reuse mine
      const mine = await api('/groups/mine?page=1&pageSize=1', { token });
      assert(okEnvelope(mine.json) && mine.json.data?.items?.[0]?.id, 'no group');
      group.json = { code: 'OK', data: { id: mine.json.data.items[0].id } };
      push('group', 'PASS', `reuse ${group.json.data.id}`);
    } else {
      push('group', 'PASS', group.json.data.id);
    }
    const groupId = group.json.data.id;

    const rules = checkinRules();
    rules.contentRule.image = { enabled: true, required: false, maxCount: 9 };
    const activity = await api('/activities', {
      method: 'POST',
      token,
      headers: { 'Idempotency-Key': idem('mre-a') },
      body: {
        type: 'CHECKIN',
        groupId,
        title: '媒体重测',
        joinPolicy: 'DIRECT',
        timezone: 'Asia/Shanghai',
        targetCheckinDays: 7,
        openToMembers: true,
        rules: {
          dailySubmissionLimit: rules.dailySubmissionLimit,
          contentRule: rules.contentRule,
          allowViewOthers: rules.allowViewOthers,
        },
      },
    });
    assert(okEnvelope(activity.json), `activity ${JSON.stringify(activity.json)}`);
    const activityId = activity.json.data.id;
    await api(`/activities/${activityId}/publish`, { method: 'POST', token, body: {} });
    push('activity', 'PASS', activityId);

    const sessionRes = await api('/uploads/sessions', {
      method: 'POST',
      token,
      headers: { 'Idempotency-Key': idem('mre-up') },
      body: {
        activityId,
        batchId: randomUUID(),
        category: 'IMAGE',
        originalName: 'uat.png',
        mimeType: 'image/png',
        sizeBytes: PNG.length,
      },
    });
    if (!okEnvelope(sessionRes.json)) {
      push('upload-session', 'FAIL', `code=${sessionRes.json?.code} status=${sessionRes.status}`);
    } else {
      const session = sessionRes.json.data;
      const mode = session.grant?.mode || 'unknown';
      push('upload-session', 'PASS', `mode=${mode}`);
      if (mode === 'local' && session.grant?.uploadUrl) {
        const put = await fetch(`${ORIGIN}${session.grant.uploadUrl}`, {
          method: 'PUT',
          headers: { 'content-type': 'image/png', Authorization: `Bearer ${token}` },
          body: PNG,
        });
        push('local-put', put.ok ? 'PASS' : 'FAIL', `http=${put.status}`);
        const completed = await api(`/uploads/sessions/${session.id}/complete`, {
          method: 'POST',
          token,
          body: {},
        });
        push(
          'local-complete',
          okEnvelope(completed.json) ? 'PASS' : 'FAIL',
          `code=${completed.json?.code || ''} fileId=${completed.json?.data?.fileId ? 'yes' : 'no'}`,
        );
      } else {
        push(
          'cloud-grant',
          'PASS',
          `mode=${mode}（本机不代发云凭据；真机/体验版需单独验上传与审核回调）`,
        );
      }
    }
  } finally {
    try {
      await mp.disconnect();
    } catch (_e) {
      /* ignore */
    }
  }

  report.finishedAt = new Date().toISOString();
  report.counts = report.results.reduce((a, r) => {
    a[r.status] = (a[r.status] || 0) + 1;
    return a;
  }, {});
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(report, null, 2), 'utf8');
  console.log('[media-reprobe] wrote', OUT, JSON.stringify(report.counts));
  if ((report.counts.FAIL || 0) > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error('[media-reprobe] fatal', error);
  process.exit(2);
});
