/**
 * 给此前 BLOCKED 的 checkin-edit 补种子并在 Automator 复测。
 */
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
  login,
  uid,
} = require('./lib/m2-integration-common.cjs');

MiniProgram.prototype.checkVersion = async function () {
  try {
    const info = await this.send('Tool.getInfo');
    if (!info || !info.SDKVersion || info.SDKVersion === 'dev') return;
  } catch (_error) {
    /* ignore */
  }
};

const OUT_DIR = path.join(__dirname, '..', 'docs', 'device-uat-20261217');
const AUTO_PORT = Number(process.env.EASYHE_AUTO_PORT || 9420);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`timeout ${label}`)), ms)),
  ]);
}

async function injectSession(miniProgram, session) {
  const pairs = [
    ['easyhe_access_token', session.accessToken],
    ['easyhe_refresh_token', session.refreshToken],
    ['easyhe_access_expires_at', session.accessExpiresAt || ''],
    ['easyhe_refresh_expires_at', session.refreshExpiresAt || ''],
    ['easyhe_user', session.user],
  ];
  await withTimeout(
    miniProgram.evaluate((entries) => {
      entries.forEach(([key, value]) => wx.setStorageSync(key, value));
      const app = getApp();
      if (app && app.globalData && typeof app.globalData.applyInjectedSession === 'function') {
        app.globalData.applyInjectedSession();
      }
      return Boolean(wx.getStorageSync('easyhe_access_token'));
    }, pairs),
    10000,
    'inject',
  );
}

async function seed() {
  await ensureHealth({
    pass() {},
    fail(_, msg) {
      throw new Error(msg);
    },
  });
  const owner = await login(uid('p0-blocked'));
  const token = owner.accessToken;
  const todayYmd = new Date().toISOString().slice(0, 10);

  const group = await api('/groups', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': idem('p0b-g') },
    body: {
      name: `P0Blocked-${Date.now().toString(36)}`,
      visibility: 'DISCOVERABLE',
      joinPolicy: 'DIRECT',
      showMemberList: true,
    },
  });
  if (!okEnvelope(group.json)) {
    return { owner, error: `group ${group.json.code} ${group.json.message}`, group };
  }
  const groupId = group.json.data.id;

  const plan = await api(`/groups/${groupId}/plans`, {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': idem('p0b-p') },
    body: { name: 'P0计划', startDate: todayYmd, timezone: 'Asia/Shanghai' },
  });
  assert(okEnvelope(plan.json), `plan ${JSON.stringify(plan.json)}`);
  await api(`/plans/${plan.json.data.id}/publish`, { method: 'POST', token, body: {} });

  const rules = checkinRules();
  const activity = await api('/activities', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': idem('p0b-a') },
    body: {
      type: 'CHECKIN',
      groupId,
      planId: plan.json.data.id,
      title: 'P0BlockedTask',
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
  if (!okEnvelope(activity.json)) {
    return { owner, error: `activity ${activity.json.code} ${activity.json.message}`, activity };
  }
  const activityId = activity.json.data.id;
  await api(`/activities/${activityId}/publish`, { method: 'POST', token, body: {} });

  const checkin = await api('/checkins', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': idem('p0b-c') },
    body: { activityId, title: 'P0打卡', text: 'seed' },
  });
  if (!okEnvelope(checkin.json)) {
    return {
      owner,
      groupId,
      activityId,
      error: `checkin ${checkin.json.code} ${checkin.json.message}`,
      checkin,
    };
  }
  return { owner, groupId, activityId, checkinId: checkin.json.data.id };
}

async function open(mp, label, url) {
  const started = Date.now();
  try {
    await withTimeout(mp.callWxMethod('reLaunch', { url: '/pages/circles/index' }), 20000, 'reset');
    await sleep(600);
    await withTimeout(mp.callWxMethod('reLaunch', { url }), 25000, label);
    await sleep(1200);
    const page = await withTimeout(mp.currentPage(), 10000, 'cur');
    let errorText = '';
    try {
      const data = await withTimeout(page.data(), 5000, 'data');
      errorText = String((data && (data.error || data.errorText || data.loadError)) || '').trim();
    } catch (_e) {
      /* ignore */
    }
    if (errorText) {
      return {
        label,
        status: 'FAIL',
        error: `页面错误: ${errorText}`,
        actual: page && page.path,
        url,
        ms: Date.now() - started,
      };
    }
    return { label, status: 'PASS', actual: page && page.path, url, ms: Date.now() - started };
  } catch (error) {
    return {
      label,
      status: 'FAIL',
      error: String(error.message || error),
      url,
      ms: Date.now() - started,
    };
  }
}

(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  console.log('[seed-blocked] seeding...');
  const seeded = await seed();
  console.log('[seed-blocked] seed', {
    error: seeded.error || null,
    groupId: seeded.groupId,
    activityId: seeded.activityId,
    checkinId: seeded.checkinId,
  });

  const mp = await withTimeout(automator.connect({ wsEndpoint: `ws://127.0.0.1:${AUTO_PORT}` }), 90000, 'connect');
  const results = [];
  try {
    if (seeded.owner) await injectSession(mp, seeded.owner);
    if (seeded.checkinId) {
      results.push(
        await open(
          mp,
          'checkin-edit',
          `/feature-pages/checkin-edit/index?id=${encodeURIComponent(seeded.checkinId)}`,
        ),
      );
    } else {
      results.push({ label: 'checkin-edit', status: 'BLOCKED', error: seeded.error || 'no checkinId' });
    }
  } finally {
    try {
      await mp.disconnect();
    } catch (_e) {
      /* ignore */
    }
  }

  const report = {
    endedAt: new Date().toISOString(),
    seed: {
      error: seeded.error || null,
      groupId: seeded.groupId || null,
      activityId: seeded.activityId || null,
      checkinId: seeded.checkinId || null,
    },
    results,
  };
  const outPath = path.join(OUT_DIR, 'p0-fe-seed-blocked-20261221.json');
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  console.log('[seed-blocked] wrote', outPath);
  const failed = results.some((r) => r.status === 'FAIL');
  process.exit(failed ? 1 : 0);
})().catch((error) => {
  console.error('[seed-blocked] fatal', error);
  process.exit(2);
});
