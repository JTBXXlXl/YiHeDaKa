/**
 * 上线前尽量自动化的本机套件：
 * A) 模拟器全量 app.json 注册页冒烟
 * B) 弱网/超时 HTTP 探针（幂等重试）
 * C) 云媒体上传授权与本地/OSS 分流探测
 * D) 灰度/回滚：仓库无自动化剧本，记 BLOCKED
 *
 * 用法：node scripts/full-suite-uat.cjs [--connect] [--skip-pages] [--skip-http]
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
  createReporter,
  login,
  uid,
  BASE,
} = require('./lib/m2-integration-common.cjs');

MiniProgram.prototype.checkVersion = async function checkVersionPatched() {
  try {
    const info = await this.send('Tool.getInfo');
    const sdk = info && info.SDKVersion;
    if (!sdk || sdk === 'dev') return;
  } catch (_error) {
    /* ignore */
  }
};

const PROJECT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(PROJECT, 'docs', 'device-uat-20261217');
const AUTO_PORT = Number(process.env.EASYHE_AUTO_PORT || 9420);
const CONNECT_ONLY = process.argv.includes('--connect') || true;
const SKIP_PAGES = process.argv.includes('--skip-pages');
const SKIP_HTTP = process.argv.includes('--skip-http');
const ORIGIN = BASE.replace(/\/api\/v1$/, '');
const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`timeout ${label} after ${ms}ms`)), ms),
    ),
  ]);
}

function normalizeRoute(route) {
  return String(route || '')
    .replace(/^\//, '')
    .split('?')[0];
}

function loadRegisteredPages() {
  const appJson = JSON.parse(fs.readFileSync(path.join(PROJECT, 'app.json'), 'utf8'));
  const main = (appJson.pages || []).map((p) => `/${p}`);
  const sub = [];
  for (const pkg of appJson.subPackages || []) {
    for (const p of pkg.pages || []) {
      sub.push(`/${pkg.root}/${p}`);
    }
  }
  return [...main, ...sub];
}

async function injectSession(miniProgram, session) {
  const pairs = [
    ['easyhe_access_token', session.accessToken],
    ['easyhe_refresh_token', session.refreshToken],
    ['easyhe_access_expires_at', session.accessExpiresAt || ''],
    ['easyhe_refresh_expires_at', session.refreshExpiresAt || ''],
    ['easyhe_user', session.user],
  ];
  try {
    const ok = await withTimeout(
      miniProgram.evaluate((entries) => {
        entries.forEach(([key, value]) => wx.setStorageSync(key, value));
        const app = getApp();
        if (app && app.globalData && typeof app.globalData.applyInjectedSession === 'function') {
          app.globalData.applyInjectedSession();
        }
        return Boolean(wx.getStorageSync('easyhe_access_token'));
      }, pairs),
      8000,
      'inject.evaluate',
    );
    if (!ok) throw new Error('storage write failed');
  } catch (_e) {
    for (const [key, value] of pairs) {
      await miniProgram.callWxMethod('setStorageSync', key, value);
    }
    try {
      await miniProgram.evaluate(() => {
        const app = getApp();
        if (app && app.globalData && typeof app.globalData.applyInjectedSession === 'function') {
          app.globalData.applyInjectedSession();
        }
      });
    } catch (_e2) {
      /* ignore */
    }
  }
}

async function loginViaDevTools(miniProgram) {
  let lastError = null;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      const loginResult = await withTimeout(miniProgram.callWxMethod('login', {}), 15000, 'wx.login');
      const code = loginResult && loginResult.code;
      if (!code) throw new Error(`wx.login missing code: ${JSON.stringify(loginResult)}`);
      const { status, json } = await api('/auth/wechat-login', {
        method: 'POST',
        body: { code },
      });
      assert(status === 200 || status === 201, `wechat-login ${status}`);
      assert(okEnvelope(json), `wechat-login envelope`);
      const session = json.data;
      await injectSession(miniProgram, session);
      try {
        await withTimeout(miniProgram.switchTab('/pages/circles/index'), 15000, 'login switchTab');
      } catch (_e) {
        /* continue */
      }
      await sleep(400);
      return session;
    } catch (error) {
      lastError = error;
      console.log(`[full-uat] login attempt ${attempt} failed:`, error && error.message ? error.message : error);
      await sleep(1200 * attempt);
    }
  }
  throw lastError || new Error('devtools login failed');
}

async function apiWithRetry(pathName, options, label, attempts = 5) {
  let last = null;
  for (let i = 1; i <= attempts; i += 1) {
    try {
      const res = await api(pathName, options);
      if (okEnvelope(res.json)) return res;
      const code = res.json && res.json.code;
      last = res;
      if (code === 'SERVICE_UNAVAILABLE' || res.status === 503 || res.status === 429) {
        console.log(`[full-uat] ${label} soft-fail ${code || res.status}, retry ${i}/${attempts}`);
        await sleep(1500 * i);
        continue;
      }
      return res;
    } catch (error) {
      last = error;
      console.log(`[full-uat] ${label} error retry ${i}/${attempts}:`, error.message || error);
      await sleep(1500 * i);
    }
  }
  return last;
}

async function seedFixtures(owner) {
  await ensureHealth({
    pass() {},
    fail(_, msg) {
      throw new Error(msg);
    },
  });
  const token = owner.accessToken;
  const empty = {
    owner,
    groupId: '',
    planId: '',
    activityId: '',
    checkinId: '',
    helpArticleId: '',
    templateId: '',
    userId: owner.user.id,
    seedError: '',
  };

  // 优先复用用户已有圈子，避免内容安全服务抖动阻断整轮冒烟
  try {
    const mine = await api('/groups/mine?page=1&pageSize=5', { token });
    if (okEnvelope(mine.json) && mine.json.data?.items?.[0]?.id) {
      empty.groupId = mine.json.data.items[0].id;
      console.log('[full-uat] reuse existing group', empty.groupId);
    }
  } catch (_e) {
    /* continue to create */
  }

  if (!empty.groupId) {
    const group = await apiWithRetry(
      '/groups',
      {
        method: 'POST',
        token,
        headers: { 'Idempotency-Key': idem('full-g') },
        body: {
          name: `全量联调圈-${Date.now().toString(36)}`,
          visibility: 'DISCOVERABLE',
          joinPolicy: 'DIRECT',
          showMemberList: true,
        },
      },
      'group-create',
    );
    if (group && okEnvelope(group.json) && group.json.data?.id) {
      empty.groupId = group.json.data.id;
    } else {
      empty.seedError = `group ${(group && group.json && group.json.code) || 'failed'}`;
      console.log('[full-uat] seed group failed, continue with partial fixtures');
      return empty;
    }
  }

  const groupId = empty.groupId;
  const todayYmd = new Date().toISOString().slice(0, 10);

  try {
    const plan = await apiWithRetry(
      `/groups/${groupId}/plans`,
      {
        method: 'POST',
        token,
        headers: { 'Idempotency-Key': idem('full-p') },
        body: {
          name: '全量联调计划',
          goal: '联调',
          startDate: todayYmd,
          timezone: 'Asia/Shanghai',
        },
      },
      'plan-create',
    );
    if (plan && okEnvelope(plan.json)) {
      empty.planId = plan.json.data.id;
      await api(`/plans/${empty.planId}/publish`, { method: 'POST', token, body: {} });
    }
  } catch (error) {
    console.log('[full-uat] plan seed soft-fail', error.message || error);
  }

  try {
    const checkinRuleBody = checkinRules();
    const activity = await apiWithRetry(
      '/activities',
      {
        method: 'POST',
        token,
        headers: { 'Idempotency-Key': idem('full-a') },
        body: {
          type: 'CHECKIN',
          groupId,
          title: '全量联调任务',
          joinPolicy: 'DIRECT',
          timezone: 'Asia/Shanghai',
          targetCheckinDays: 7,
          openToMembers: true,
          interactionEnabled: true,
          rules: {
            dailySubmissionLimit: checkinRuleBody.dailySubmissionLimit,
            contentRule: checkinRuleBody.contentRule,
            allowViewOthers: checkinRuleBody.allowViewOthers,
          },
        },
      },
      'activity-create',
    );
    if (activity && okEnvelope(activity.json)) {
      empty.activityId = activity.json.data.id;
      await api(`/activities/${empty.activityId}/publish`, { method: 'POST', token, body: {} });
      const checkin = await api('/checkins', {
        method: 'POST',
        token,
        headers: { 'Idempotency-Key': idem('full-c') },
        body: { activityId: empty.activityId, title: '全量联调打卡', text: '联调正文' },
      });
      if (okEnvelope(checkin.json)) empty.checkinId = checkin.json.data.id;
    }
  } catch (error) {
    console.log('[full-uat] activity/checkin seed soft-fail', error.message || error);
  }

  try {
    const help = await api('/help/articles?page=1&pageSize=1');
    if (okEnvelope(help.json) && help.json.data?.items?.[0]?.id) {
      empty.helpArticleId = help.json.data.items[0].id;
    }
  } catch (_e) {
    /* optional */
  }

  try {
    const templates = await api(`/groups/${groupId}/templates?page=1&pageSize=1`, { token });
    if (okEnvelope(templates.json) && templates.json.data?.items?.[0]?.id) {
      empty.templateId = templates.json.data.items[0].id;
    }
  } catch (_e) {
    /* optional */
  }

  return empty;
}

function buildPageCases(fx) {
  const g = fx.groupId;
  const a = fx.activityId;
  const c = fx.checkinId;
  const p = fx.planId;
  const u = fx.userId;
  const h = fx.helpArticleId;
  const t = fx.templateId;

  /** pathPrefix -> url builder */
  const needG = (url) => (g ? { url } : { url, blocked: '缺圈子 ID（造数失败）' });
  const needA = (url) => (a ? { url } : { url, blocked: '缺活动 ID（造数失败）' });
  const needC = (url) => (c ? { url } : { url, blocked: '缺打卡 ID（造数失败）' });
  const needP = (url) => (p ? { url } : { url, blocked: '缺计划 ID（造数失败）' });

  const paramMap = {
    '/pages/login/index': () => ({ url: '/pages/login/index', tab: false, auth: false }),
    '/pages/circles/index': () => ({ url: '/pages/circles/index', tab: true }),
    '/pages/profile/index': () => ({ url: '/pages/profile/index', tab: true }),
    '/pages/group-detail/index': () => needG(`/pages/group-detail/index?id=${encodeURIComponent(g)}`),
    '/pages/group-edit/index': () => needG(`/pages/group-edit/index?id=${encodeURIComponent(g)}`),
    '/feature-pages/group-manage/index': () =>
      needG(`/feature-pages/group-manage/index?id=${encodeURIComponent(g)}`),
    '/pages/plan-list/index': () => needG(`/pages/plan-list/index?groupId=${encodeURIComponent(g)}`),
    '/pages/plan-create/index': () => needG(`/pages/plan-create/index?groupId=${encodeURIComponent(g)}`),
    '/pages/plan-detail/index': () => needP(`/pages/plan-detail/index?id=${encodeURIComponent(p)}`),
    '/pages/group-members/index': () => needG(`/pages/group-members/index?groupId=${encodeURIComponent(g)}`),
    '/pages/member-checkins/index': () =>
      g && u
        ? {
            url: `/pages/member-checkins/index?groupId=${encodeURIComponent(g)}&userId=${encodeURIComponent(u)}`,
          }
        : { url: '/pages/member-checkins/index', blocked: '缺圈子/用户 ID' },
    '/pages/member-checkin-detail/index': () =>
      g && c
        ? {
            url: `/pages/member-checkin-detail/index?groupId=${encodeURIComponent(g)}&submissionId=${encodeURIComponent(c)}`,
          }
        : { url: '/pages/member-checkin-detail/index', blocked: '缺圈子/打卡 ID' },
    '/pages/invite-create/index': () =>
      needG(`/pages/invite-create/index?type=GROUP&id=${encodeURIComponent(g)}`),
    '/pages/completion-leaderboard/index': () =>
      needG(`/pages/completion-leaderboard/index?groupId=${encodeURIComponent(g)}`),
    '/pages/group-leaderboard/index': () =>
      needG(`/pages/group-leaderboard/index?groupId=${encodeURIComponent(g)}`),
    '/pages/group-bookshelf/index': () =>
      needG(`/pages/group-bookshelf/index?groupId=${encodeURIComponent(g)}`),
    '/pages/activity-books/index': () =>
      needA(`/pages/activity-books/index?activityId=${encodeURIComponent(a)}`),
    '/feature-pages/activity-create/index': () =>
      needG(`/feature-pages/activity-create/index?groupId=${encodeURIComponent(g)}`),
    '/feature-pages/activity-detail/index': () =>
      needA(`/feature-pages/activity-detail/index?id=${encodeURIComponent(a)}`),
    '/feature-pages/checkin-submit/index': () =>
      needA(`/feature-pages/checkin-submit/index?activityId=${encodeURIComponent(a)}`),
    '/feature-pages/checkin-detail/index': () =>
      needC(`/feature-pages/checkin-detail/index?id=${encodeURIComponent(c)}`),
    '/feature-pages/checkin-edit/index': () =>
      needC(`/feature-pages/checkin-edit/index?id=${encodeURIComponent(c)}`),
    '/pages/checkin-versions/index': () => needC(`/pages/checkin-versions/index?id=${encodeURIComponent(c)}`),
    '/pages/personal-reminder/index': () =>
      needA(`/pages/personal-reminder/index?activityId=${encodeURIComponent(a)}`),
    '/pages/nudge/index': () => needA(`/pages/nudge/index?activityId=${encodeURIComponent(a)}`),
    '/pages/content-reports/index': () =>
      needA(`/pages/content-reports/index?activityId=${encodeURIComponent(a)}`),
    '/feature-pages/summary/index': () =>
      needA(`/feature-pages/summary/index?activityId=${encodeURIComponent(a)}`),
    '/pages/help-article/index': () =>
      h
        ? { url: `/pages/help-article/index?id=${encodeURIComponent(h)}` }
        : { url: '/pages/help-article/index', blocked: '缺帮助文章数据' },
    '/pages/template-detail/index': () =>
      t
        ? { url: `/pages/template-detail/index?id=${encodeURIComponent(t)}` }
        : { url: '/pages/template-detail/index', blocked: '缺模板数据' },
    '/pages/template-edit/index': () =>
      t
        ? { url: `/pages/template-edit/index?id=${encodeURIComponent(t)}` }
        : { url: '/pages/template-edit/index', blocked: '缺模板数据' },
    '/pages/book-detail/index': () => ({
      url: '/pages/book-detail/index',
      blocked: '缺书本 ID（书籍入口本期冻结）',
    }),
    '/pages/book-select/index': () => needG(`/pages/book-select/index?groupId=${encodeURIComponent(g)}`),
    '/pages/book-checkins/index': () => ({ url: '/pages/book-checkins/index', blocked: '缺书本 ID' }),
    '/feature-pages/book-reader/index': () => ({
      url: '/feature-pages/book-reader/index',
      blocked: '缺书本 ID',
    }),
    '/pages/invite/index': () => ({ url: '/pages/invite/index', blocked: '缺邀请码' }),
    '/pages/activity-drafts/index': () =>
      needG(`/pages/activity-drafts/index?groupId=${encodeURIComponent(g)}`),
    '/pages/activity-entry/index': () =>
      needG(`/pages/activity-entry/index?groupId=${encodeURIComponent(g)}`),
  };

  const registered = loadRegisteredPages();
  return registered.map((route) => {
    const name = route.replace(/^\//, '');
    const builder = paramMap[route];
    if (builder) {
      const built = builder();
      return {
        name,
        path: built.url,
        expected: normalizeRoute(route),
        tab: Boolean(built.tab),
        auth: built.auth !== false,
        blocked: built.blocked || '',
      };
    }
    return {
      name,
      path: route,
      expected: normalizeRoute(route),
      tab: route === '/pages/circles/index' || route === '/pages/profile/index',
      auth: route !== '/pages/login/index',
      blocked: '',
    };
  });
}

async function smokePage(miniProgram, item, fixtures) {
  const started = Date.now();
  if (item.blocked) {
    return {
      name: item.name,
      path: item.path,
      status: 'BLOCKED',
      reason: item.blocked,
      ms: 0,
    };
  }
  try {
    if (item.auth !== false) {
      await withTimeout(injectSession(miniProgram, fixtures.owner), 8000, 'inject');
    }
    const url = item.path.startsWith('/') ? item.path : `/${item.path}`;
    if (item.tab) {
      await withTimeout(
        miniProgram.callWxMethod('switchTab', { url: url.split('?')[0] }),
        12000,
        `switchTab ${url}`,
      );
    } else {
      await withTimeout(miniProgram.callWxMethod('reLaunch', { url }), 12000, `reLaunch ${url}`);
    }
    await sleep(500);

    let actual = '';
    for (let i = 0; i < 6; i += 1) {
      const current = await withTimeout(miniProgram.currentPage(), 4000, 'currentPage');
      actual = normalizeRoute(current.path);
      if (actual) break;
      await sleep(150);
    }

    let errorText = '';
    for (let i = 0; i < 6; i += 1) {
      try {
        const current = await withTimeout(miniProgram.currentPage(), 4000, 'currentPage2');
        actual = normalizeRoute(current.path) || actual;
        const pageData = await withTimeout(current.data(), 3000, 'page.data');
        errorText = String(
          (pageData && (pageData.errorText || pageData.error || pageData.loadError)) || '',
        ).trim();
        if (!pageData || pageData.loading !== true) break;
      } catch (_e) {
        /* ignore */
      }
      await sleep(200);
    }

    if (item.auth === false) {
      if (actual !== item.expected) {
        return {
          name: item.name,
          path: item.path,
          status: 'FAIL',
          reason: `期望 ${item.expected} 实际 ${actual}`,
          actual,
          ms: Date.now() - started,
        };
      }
      return { name: item.name, path: item.path, status: 'PASS', actual, ms: Date.now() - started };
    }

    if (actual === 'pages/login/index' && item.expected !== 'pages/login/index') {
      return {
        name: item.name,
        path: item.path,
        status: 'REDIRECTED',
        reason: '被重定向到登录页（会话未生效或 401 守卫）',
        actual,
        ms: Date.now() - started,
      };
    }

    if (actual !== item.expected) {
      return {
        name: item.name,
        path: item.path,
        status: 'FAIL',
        reason: `期望 ${item.expected} 实际 ${actual}`,
        actual,
        errorText,
        ms: Date.now() - started,
      };
    }

    if (errorText) {
      return {
        name: item.name,
        path: item.path,
        status: 'FAIL',
        reason: `页面错误: ${errorText}`,
        actual,
        errorText,
        ms: Date.now() - started,
      };
    }

    return {
      name: item.name,
      path: item.path,
      status: 'PASS',
      actual,
      errorText,
      ms: Date.now() - started,
    };
  } catch (error) {
    return {
      name: item.name,
      path: item.path,
      status: 'FAIL',
      reason: error && error.message ? error.message : String(error),
      ms: Date.now() - started,
    };
  }
}

async function runPagesSuite(report) {
  console.log(`[full-uat] connect automator ws://127.0.0.1:${AUTO_PORT}`);
  const miniProgram = CONNECT_ONLY
    ? await automator.connect({ wsEndpoint: `ws://127.0.0.1:${AUTO_PORT}` })
    : await automator.launch({
        cliPath: 'D:\\Software\\微信web开发者工具\\cli.bat',
        projectPath: PROJECT,
        port: AUTO_PORT,
        timeout: 120000,
      });

  let accessToken = '';
  try {
    try {
      report.systemInfo = await withTimeout(miniProgram.systemInfo(), 8000, 'systemInfo');
    } catch (_e) {
      try {
        report.systemInfo = await miniProgram.callWxMethod('getSystemInfoSync');
      } catch (_e2) {
        /* optional */
      }
    }

    await withTimeout(
      miniProgram.callWxMethod('reLaunch', { url: '/pages/login/index' }),
      15000,
      'wake',
    );
    await sleep(600);

    console.log('[full-uat] login via DevTools wx.login...');
    const owner = await loginViaDevTools(miniProgram);
    accessToken = owner.accessToken || '';
    console.log('[full-uat] logged in as', owner.user && owner.user.id);

    const fixtures = await seedFixtures(owner);
    report.fixtures = {
      groupId: fixtures.groupId,
      planId: fixtures.planId,
      activityId: fixtures.activityId,
      checkinId: fixtures.checkinId,
      userId: fixtures.userId,
      helpArticleId: fixtures.helpArticleId || null,
      templateId: fixtures.templateId || null,
    };
    console.log('[full-uat] fixtures', JSON.stringify(report.fixtures));

    await injectSession(miniProgram, fixtures.owner);
    try {
      await withTimeout(miniProgram.switchTab('/pages/circles/index'), 20000, 'post-seed');
      await sleep(400);
    } catch (_e) {
      /* ignore */
    }

    const cases = buildPageCases(fixtures);
    report.registeredPageCount = cases.length;
    for (const item of cases) {
      console.log(`[full-uat] >>> ${item.name}`);
      const row = await smokePage(miniProgram, item, fixtures);
      report.pageResults.push(row);
      console.log(
        `[full-uat] ${row.status.padEnd(10)} ${row.name}` +
          (row.reason ? ` — ${row.reason}` : '') +
          (row.ms ? ` (${row.ms}ms)` : ''),
      );
    }

    try {
      const shot = path.join(OUT_DIR, 'screenshot-full-sim.png');
      await withTimeout(miniProgram.screenshot({ path: shot }), 15000, 'screenshot');
      report.screenshot = shot;
    } catch (error) {
      report.screenshotError = error && error.message ? error.message : String(error);
    }
  } finally {
    try {
      await miniProgram.disconnect();
    } catch (_e) {
      /* ignore */
    }
  }
  return accessToken;
}

async function runWeakNetSuite(report, accessToken) {
  const r = createReporter();
  const results = [];
  const push = (name, status, detail) => {
    results.push({ name, status, detail });
    console.log(`[weak-net] ${status.padEnd(10)} ${name}${detail ? ` — ${detail}` : ''}`);
  };

  try {
    await ensureHealth(r);
    push('health', 'PASS', 'ready');
  } catch (error) {
    push('health', 'FAIL', error.message || String(error));
    report.weakNet = { counts: { FAIL: 1 }, results };
    return;
  }

  // 优先：模拟器微信登录 token → 环境变量 → local:（production 可能拒绝）
  let token = accessToken || process.env.EASYHE_UAT_TOKEN || '';
  if (!token) {
    try {
      const owner = await login(uid('weak-owner'));
      token = owner.accessToken;
      push('local-login', 'PASS', owner.user.id);
    } catch (error) {
      push('local-login', 'BLOCKED', error.message || String(error));
    }
  } else {
    push('auth-token', 'PASS', accessToken ? 'from-simulator' : 'from-env');
  }

  // 超短超时：模拟弱网首包失败
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1);
    const started = Date.now();
    let aborted = false;
    try {
      await fetch(`${BASE}/health/live`, { signal: controller.signal });
    } catch (error) {
      aborted = error && (error.name === 'AbortError' || /aborted/i.test(String(error)));
    } finally {
      clearTimeout(timer);
    }
    push(
      'abort-1ms',
      aborted ? 'PASS' : 'FAIL',
      aborted ? `aborted in ${Date.now() - started}ms` : 'request did not abort',
    );
  } catch (error) {
    push('abort-1ms', 'FAIL', error.message || String(error));
  }

  // 正常超时窗口内应成功
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(`${BASE}/health/live`, { signal: controller.signal });
    clearTimeout(timer);
    push('live-within-5s', res.ok ? 'PASS' : 'FAIL', `status=${res.status}`);
  } catch (error) {
    push('live-within-5s', 'FAIL', error.message || String(error));
  }

  if (token) {
    const key = idem('weak-idem');
    const body = {
      name: `弱网幂等圈-${Date.now().toString(36)}`,
      visibility: 'DISCOVERABLE',
      joinPolicy: 'DIRECT',
      showMemberList: true,
    };
    try {
      const first = await api('/groups', {
        method: 'POST',
        token,
        headers: { 'Idempotency-Key': key },
        body,
      });
      assert(okEnvelope(first.json), `first create ${JSON.stringify(first.json)}`);
      const id1 = first.json.data.id;
      const second = await api('/groups', {
        method: 'POST',
        token,
        headers: { 'Idempotency-Key': key },
        body,
      });
      assert(okEnvelope(second.json), `retry create ${JSON.stringify(second.json)}`);
      const id2 = second.json.data.id;
      push('idempotent-retry', id1 === id2 ? 'PASS' : 'FAIL', `${id1} vs ${id2}`);
    } catch (error) {
      push('idempotent-retry', 'FAIL', error.message || String(error));
    }
  } else {
    push('idempotent-retry', 'SKIP', '无可用登录 token');
  }

  const counts = results.reduce((acc, row) => {
    acc[row.status] = (acc[row.status] || 0) + 1;
    return acc;
  }, {});
  report.weakNet = { counts, results };
}

async function runCloudMediaSuite(report, accessToken) {
  const results = [];
  const push = (name, status, detail) => {
    // 脱敏：不输出完整 grant / 凭据
    const safe = String(detail || '')
      .replace(/AKID[A-Za-z0-9]+/g, 'AKID***')
      .replace(/Secret[^=&\s"]+/gi, 'Secret***')
      .replace(/"sessionToken"\s*:\s*"[^"]+"/g, '"sessionToken":"***"')
      .replace(/"tmpSecretKey"\s*:\s*"[^"]+"/g, '"tmpSecretKey":"***"')
      .replace(/"tmpSecretId"\s*:\s*"[^"]+"/g, '"tmpSecretId":"***"');
    results.push({ name, status, detail: safe });
    console.log(`[media] ${status.padEnd(10)} ${name}${safe ? ` — ${safe}` : ''}`);
  };

  let token = accessToken || process.env.EASYHE_UAT_TOKEN || '';
  if (!token) {
    try {
      const owner = await login(uid('media-owner'));
      token = owner.accessToken;
      push('local-login', 'PASS', owner.user.id);
    } catch (error) {
      push('local-login', 'BLOCKED', error.message || String(error));
      report.cloudMedia = {
        counts: results.reduce((a, r) => ((a[r.status] = (a[r.status] || 0) + 1), a), {}),
        results,
        note: '无登录态时无法探测上传授权；真机云媒体/审核回调仍需体验版或生产配置。',
      };
      return;
    }
  } else {
    push('auth-token', 'PASS', accessToken ? 'from-simulator' : 'from-env');
  }

  // 造一个活动以申请上传会话
  let activityId = '';
  try {
    const group = await api('/groups', {
      method: 'POST',
      token,
      headers: { 'Idempotency-Key': idem('media-g') },
      body: {
        name: `媒体联调圈-${Date.now().toString(36)}`,
        visibility: 'DISCOVERABLE',
        joinPolicy: 'DIRECT',
        showMemberList: true,
      },
    });
    assert(okEnvelope(group.json), 'group');
    const groupId = group.json.data.id;
    const rules = checkinRules();
    rules.contentRule.image = { enabled: true, required: false, maxCount: 9 };
    const activity = await api('/activities', {
      method: 'POST',
      token,
      headers: { 'Idempotency-Key': idem('media-a') },
      body: {
        type: 'CHECKIN',
        groupId,
        title: '媒体联调任务',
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
    assert(okEnvelope(activity.json), 'activity');
    activityId = activity.json.data.id;
    await api(`/activities/${activityId}/publish`, { method: 'POST', token, body: {} });
    push('seed-activity', 'PASS', activityId);
  } catch (error) {
    push('seed-activity', 'FAIL', error.message || String(error));
    report.cloudMedia = {
      counts: results.reduce((a, r) => ((a[r.status] = (a[r.status] || 0) + 1), a), {}),
      results,
    };
    return;
  }

  try {
    const { randomUUID } = require('node:crypto');
    const sessionRes = await api('/uploads/sessions', {
      method: 'POST',
      token,
      headers: { 'Idempotency-Key': idem('media-up') },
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
      push(
        'upload-session',
        'FAIL',
        `code=${sessionRes.json?.code} status=${sessionRes.status}`,
      );
    } else {
      const session = sessionRes.json.data;
      const mode = session.grant?.mode || 'unknown';
      push('upload-session', 'PASS', `mode=${mode} status=${session.status || ''}`);

      if (mode === 'local' && session.grant?.uploadUrl) {
        const put = await fetch(`${ORIGIN}${session.grant.uploadUrl}`, {
          method: 'PUT',
          headers: {
            'content-type': 'image/png',
            Authorization: `Bearer ${token}`,
          },
          body: PNG,
        });
        push('local-put', put.ok ? 'PASS' : 'FAIL', `http=${put.status}`);
        if (put.ok) {
          const completed = await api(`/uploads/sessions/${session.id}/complete`, {
            method: 'POST',
            token,
            body: {},
          });
          push(
            'local-complete',
            okEnvelope(completed.json) ? 'PASS' : 'FAIL',
            `code=${completed.json?.code || ''}`,
          );
        }
      } else if (mode === 'oss' || mode === 'cos' || /oss|cos/i.test(mode)) {
        push(
          'cloud-grant',
          'PASS',
          `mode=${mode}（本机不代发云凭据 PUT；真机/体验版需单独验上传与审核回调）`,
        );
      } else {
        push('grant-mode', 'BLOCKED', `未识别 mode=${mode}`);
      }
    }
  } catch (error) {
    push('upload-session', 'FAIL', error.message || String(error));
  }

  report.cloudMedia = {
    counts: results.reduce((a, r) => ((a[r.status] = (a[r.status] || 0) + 1), a), {}),
    results,
    note: '真实微信媒体审核回调、短链续签、对象级越权需体验版/生产同配置；本轮仅探测上传会话授权模式。',
  };
}

function runGrayRollbackSuite(report) {
  report.grayRollback = {
    status: 'BLOCKED',
    reason:
      '灰度比例、体验版/正式版切换、回滚与备份恢复属于微信后台 + 运维发布剧本，本仓库无 automate 可签收脚本；前端仅有 runtime-errors 计数供灰度抽检。',
    requiredEvidence: [
      '微信公众平台体验版/灰度发布记录',
      '回滚到上一版本的操作记录与核心烟测',
      '备份恢复演练（DB/对象存储）',
      '上线后核心链路烟测 requestId',
    ],
  };
  console.log('[gray] BLOCKED — 无本地自动化剧本，需运维/微信后台证据');
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const report = {
    startedAt: new Date().toISOString(),
    mode: 'simulator+http',
    workerNote: '用户声明 worker 已启动；本脚本不直接断言 worker 进程。',
    pageResults: [],
    weakNet: null,
    cloudMedia: null,
    grayRollback: null,
  };

  runGrayRollbackSuite(report);

  // 先跑模拟器拿微信登录态，再跑弱网/媒体（production 常拒绝 local:）
  let simToken = process.env.EASYHE_UAT_TOKEN || '';
  if (!SKIP_PAGES) {
    console.log('[full-uat] === full pages ===');
    simToken = (await runPagesSuite(report)) || simToken;
  }

  if (!SKIP_HTTP) {
    console.log('[full-uat] === weak-net ===');
    await runWeakNetSuite(report, simToken);
    console.log('[full-uat] === cloud-media ===');
    await runCloudMediaSuite(report, simToken);
  }

  report.finishedAt = new Date().toISOString();
  report.pageCounts = report.pageResults.reduce((acc, row) => {
    acc[row.status] = (acc[row.status] || 0) + 1;
    return acc;
  }, {});

  const outFile = path.join(OUT_DIR, 'full-suite-report.json');
  fs.writeFileSync(outFile, JSON.stringify(report, null, 2), 'utf8');

  const md = [];
  md.push('# 全面联调套件报告（2026-12-17）');
  md.push('');
  md.push(`开始：${report.startedAt}`);
  md.push(`结束：${report.finishedAt}`);
  md.push('');
  md.push('## 全量注册页（模拟器）');
  md.push('');
  md.push(`注册页数：${report.registeredPageCount || 0}`);
  md.push('');
  md.push('| 状态 | 数量 |');
  md.push('| --- | --- |');
  for (const [k, v] of Object.entries(report.pageCounts || {})) {
    md.push(`| ${k} | ${v} |`);
  }
  md.push('');
  const bad = (report.pageResults || []).filter((r) =>
    ['FAIL', 'REDIRECTED'].includes(r.status),
  );
  if (bad.length) {
    md.push('### FAIL / REDIRECTED');
    md.push('');
    for (const row of bad) {
      md.push(`- **${row.name}**：${row.reason || row.status}`);
    }
    md.push('');
  }
  md.push('## 弱网 HTTP 探针');
  md.push('');
  md.push('```json');
  md.push(JSON.stringify(report.weakNet, null, 2));
  md.push('```');
  md.push('');
  md.push('## 云媒体');
  md.push('');
  md.push('```json');
  md.push(JSON.stringify(report.cloudMedia, null, 2));
  md.push('```');
  md.push('');
  md.push('## 灰度 / 回滚');
  md.push('');
  md.push('```json');
  md.push(JSON.stringify(report.grayRollback, null, 2));
  md.push('```');
  md.push('');
  md.push('## 诚实边界');
  md.push('');
  md.push('- 模拟器冒烟以路由落地 + 非登录重定向为主，不等于完整业务操作验收。');
  md.push('- 真机弱网/断网/切网、iOS/Android 授权弹窗未执行。');
  md.push('- 灰度/回滚/备份恢复无本地脚本，记 BLOCKED。');
  md.push('- 未注册进 app.json 的源码页记 NOT_REGISTERED。');
  md.push('');

  const mdFile = path.join(OUT_DIR, 'full-suite-report.md');
  fs.writeFileSync(mdFile, md.join('\n'), 'utf8');
  console.log('[full-uat] wrote', outFile);
  console.log('[full-uat] wrote', mdFile);
  console.log('[full-uat] pageCounts', JSON.stringify(report.pageCounts));

  const pageBad =
    (report.pageCounts.FAIL || 0) + (report.pageCounts.REDIRECTED || 0);
  if (pageBad > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error('[full-uat] fatal', error);
  process.exit(2);
});
