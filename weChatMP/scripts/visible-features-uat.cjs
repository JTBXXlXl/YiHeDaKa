/**
 * 按当前小程序可视入口做开发者工具联调冒烟。
 * - 先 HTTP 造数并注入 storage 登录态
 * - 路由必须落在目标页（登录重定向记 REDIRECTED，缺参记 BLOCKED）
 * - 书籍/孤儿/平台页默认 SKIP（非当前可视入口）
 * 用法：node scripts/visible-features-uat.cjs [--connect] [--remote]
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
  signinRules,
  isoIn,
  ensureHealth,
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
const OUT_DIR = path.join(PROJECT, 'docs', 'device-uat-20261126');
const AUTO_PORT = Number(process.env.EASYHE_AUTO_PORT || 9420);
const USE_REMOTE = process.argv.includes('--remote');
const CONNECT_ONLY = process.argv.includes('--connect') || true; // 默认连接已开 IDE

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

async function readStoredSession(miniProgram) {
  const accessToken = await miniProgram.callWxMethod('getStorageSync', 'easyhe_access_token');
  const refreshToken = await miniProgram.callWxMethod('getStorageSync', 'easyhe_refresh_token');
  const user = await miniProgram.callWxMethod('getStorageSync', 'easyhe_user');
  const accessExpiresAt = await miniProgram.callWxMethod('getStorageSync', 'easyhe_access_expires_at');
  const refreshExpiresAt = await miniProgram.callWxMethod(
    'getStorageSync',
    'easyhe_refresh_expires_at',
  );
  if (!accessToken || !user || !user.id) return null;
  // 校验 token 仍可用（不打印凭证）
  const me = await api('/auth/me', { token: accessToken });
  if (!(me.status === 200 && okEnvelope(me.json))) return null;
  return {
    accessToken,
    refreshToken: refreshToken || '',
    accessExpiresAt: accessExpiresAt || '',
    refreshExpiresAt: refreshExpiresAt || '',
    user: me.json.data || user,
  };
}

async function loginViaDevTools(miniProgram) {
  const existing = await readStoredSession(miniProgram);
  if (existing) {
    console.log('[vis-uat] reuse stored session user=', existing.user.id);
    await injectSession(miniProgram, existing);
    try {
      await withTimeout(miniProgram.switchTab('/pages/circles/index'), 15000, 'reuse switchTab');
    } catch (_e) {
      /* continue */
    }
    return existing;
  }

  let lastError = null;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      // 避开登录页隐私弹窗：直接拿模拟器 wx.login code，再走后端 /auth/wechat-login。
      const loginResult = await withTimeout(miniProgram.callWxMethod('login', {}), 15000, 'wx.login');
      const code = loginResult && loginResult.code;
      if (!code) throw new Error(`wx.login missing code: ${JSON.stringify(loginResult)}`);
      const { status, json } = await api('/auth/wechat-login', {
        method: 'POST',
        body: { code },
      });
      assert(
        status === 200 || status === 201,
        `wechat-login ${status} ${JSON.stringify(json)}`,
      );
      assert(okEnvelope(json), `wechat-login envelope ${JSON.stringify(json)}`);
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
      const msg = error && error.message ? error.message : String(error);
      console.log(`[vis-uat] login attempt ${attempt} failed: ${msg}`);
      await sleep(1500 * attempt);
    }
  }
  throw lastError || new Error('devtools login failed');
}

async function seedFixtures(owner) {
  await ensureHealth({ pass() {}, fail(_, msg) { throw new Error(msg); } });
  const token = owner.accessToken;
  const group = await api('/groups', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': idem('vis-g') },
    body: {
      name: `可视联调圈-${Date.now().toString(36)}`,
      visibility: 'DISCOVERABLE',
      joinPolicy: 'DIRECT',
      showMemberList: true,
    },
  });
  assert(okEnvelope(group.json), `group ${JSON.stringify(group.json)}`);
  const groupId = group.json.data.id;

  const todayYmd = new Date().toISOString().slice(0, 10);
  const plan = await api(`/groups/${groupId}/plans`, {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': idem('vis-p') },
    body: { name: '可视联调计划', goal: '联调', startDate: todayYmd, timezone: 'Asia/Shanghai' },
  });
  assert(okEnvelope(plan.json), `plan ${JSON.stringify(plan.json)}`);
  const planId = plan.json.data.id;
  const publishedPlan = await api(`/plans/${planId}/publish`, { method: 'POST', token, body: {} });
  assert(
    okEnvelope(publishedPlan.json) || publishedPlan.status === 200 || publishedPlan.status === 409,
    `plan publish ${JSON.stringify(publishedPlan.json)}`,
  );

  const activity = await api('/activities', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': idem('vis-a') },
    body: {
      type: 'CHECKIN',
      groupId,
      title: '可视联调任务',
      joinPolicy: 'DIRECT',
      timezone: 'Asia/Shanghai',
      startAt: isoIn(-1),
      endAt: isoIn(48),
      rules: {
        ...checkinRules(),
        dailyStartTime: '00:00',
        dailyEndTime: '23:59',
      },
    },
  });
  assert(okEnvelope(activity.json), `activity ${JSON.stringify(activity.json)}`);
  const activityId = activity.json.data.id;
  const published = await api(`/activities/${activityId}/publish`, {
    method: 'POST',
    token,
    body: {},
  });
  assert(okEnvelope(published.json), `publish ${JSON.stringify(published.json)}`);

  const checkin = await api('/checkins', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': idem('vis-c') },
    body: { activityId, title: '可视联调打卡', text: '联调正文' },
  });
  assert(okEnvelope(checkin.json), `checkin ${JSON.stringify(checkin.json)}`);
  const checkinId = checkin.json.data.id;

  const signinActivity = await api('/activities', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': idem('vis-sa') },
    body: {
      type: 'SIGNIN',
      groupId,
      title: '可视联调签到',
      joinPolicy: 'DIRECT',
      timezone: 'Asia/Shanghai',
      startAt: isoIn(-1),
      endAt: isoIn(48),
      rules: signinRules(),
    },
  });
  assert(okEnvelope(signinActivity.json), `signin activity ${JSON.stringify(signinActivity.json)}`);
  const signinActivityId = signinActivity.json.data.id;
  const publishedSignin = await api(`/activities/${signinActivityId}/publish`, {
    method: 'POST',
    token,
    body: {},
  });
  assert(okEnvelope(publishedSignin.json), `signin publish ${JSON.stringify(publishedSignin.json)}`);

  let helpArticleId = '';
  try {
    const help = await api('/help/articles?page=1&pageSize=1');
    if (okEnvelope(help.json) && help.json.data?.items?.[0]?.id) {
      helpArticleId = help.json.data.items[0].id;
    } else if (okEnvelope(help.json) && Array.isArray(help.json.data) && help.json.data[0]?.id) {
      helpArticleId = help.json.data[0].id;
    }
  } catch (_e) {
    /* optional */
  }

  return {
    owner,
    groupId,
    planId,
    activityId,
    signinActivityId,
    checkinId,
    helpArticleId,
    userId: owner.user.id,
  };
}

async function injectSession(miniProgram, session) {
  const pairs = [
    ['easyhe_access_token', session.accessToken],
    ['easyhe_refresh_token', session.refreshToken],
    ['easyhe_access_expires_at', session.accessExpiresAt || ''],
    ['easyhe_refresh_expires_at', session.refreshExpiresAt || ''],
    ['easyhe_user', session.user],
  ];
  for (const [key, value] of pairs) {
    await miniProgram.callWxMethod('setStorageSync', key, value);
  }
}

function buildCases(fx) {
  const g = fx.groupId;
  const a = fx.activityId;
  const sa = fx.signinActivityId;
  const c = fx.checkinId;
  const p = fx.planId;
  const u = fx.userId;
  const h = fx.helpArticleId;

  /** @type {{name:string,path:string,tab?:boolean,auth?:boolean,scope:'visible'|'orphan'|'books'|'staff',missingParam?:boolean}[]} */
  const visible = [
    { name: '登录页', path: '/pages/login/index', auth: false, scope: 'visible' },
    { name: '圈子 Tab', path: '/pages/circles/index', tab: true, scope: 'visible' },
    { name: '我的 Tab', path: '/pages/profile/index', tab: true, scope: 'visible' },
    { name: '资料编辑', path: '/pages/profile-edit/index', scope: 'visible' },
    { name: '账号与安全', path: '/pages/account/index', scope: 'visible' },
    { name: '打卡与消息提醒', path: '/pages/notifications/index', scope: 'visible' },
    { name: '帮助中心', path: '/pages/help/index', scope: 'visible' },
    ...(h
      ? [{ name: '帮助文章', path: `/pages/help-article/index?id=${encodeURIComponent(h)}`, scope: 'visible' }]
      : [{ name: '帮助文章', path: '/pages/help-article/index', scope: 'visible', missingParam: true }]),
    { name: '法律信息', path: '/pages/legal/index', scope: 'visible' },
    { name: '服务协议', path: '/pages/service-agreement/index', scope: 'visible' },
    { name: '隐私政策', path: '/pages/privacy-policy/index', scope: 'visible' },
    { name: '新手引导', path: '/pages/onboarding-guide/index', scope: 'visible' },
    { name: '站内信', path: '/pages/inbox/index', scope: 'visible' },
    { name: '我的圈子', path: '/pages/my-circles/index', scope: 'visible' },
    { name: '创建圈子', path: '/pages/group-create/index', scope: 'visible' },
    { name: '搜索圈子', path: '/pages/group-search/index', scope: 'visible' },
    { name: '圈子详情', path: `/pages/group-detail/index?id=${encodeURIComponent(g)}`, scope: 'visible' },
    { name: '圈子管理', path: `/feature-pages/group-manage/index?id=${encodeURIComponent(g)}`, scope: 'visible' },
    { name: '圈子编辑', path: `/pages/group-edit/index?id=${encodeURIComponent(g)}`, scope: 'visible' },
    { name: '计划列表', path: `/pages/plan-list/index?groupId=${encodeURIComponent(g)}`, scope: 'visible' },
    { name: '创建计划', path: `/pages/plan-create/index?groupId=${encodeURIComponent(g)}`, scope: 'visible' },
    { name: '计划详情', path: `/pages/plan-detail/index?id=${encodeURIComponent(p)}`, scope: 'visible' },
    { name: '圈子任务', path: `/pages/group-tasks/index?groupId=${encodeURIComponent(g)}`, scope: 'visible' },
    { name: '圈子成员', path: `/pages/group-members/index?groupId=${encodeURIComponent(g)}`, scope: 'visible' },
    {
      name: '成员打卡',
      path: `/pages/member-checkins/index?groupId=${encodeURIComponent(g)}&userId=${encodeURIComponent(u)}`,
      scope: 'visible',
    },
    {
      name: '成员打卡详情',
      path: `/pages/member-checkin-detail/index?groupId=${encodeURIComponent(g)}&submissionId=${encodeURIComponent(c)}`,
      scope: 'visible',
    },
    {
      name: '创建邀请',
      path: `/pages/invite-create/index?type=GROUP&id=${encodeURIComponent(g)}`,
      scope: 'visible',
    },
    {
      name: '完成榜',
      path: `/pages/completion-leaderboard/index?groupId=${encodeURIComponent(g)}`,
      scope: 'visible',
    },
    { name: '创建活动', path: `/feature-pages/activity-create/index?groupId=${encodeURIComponent(g)}`, scope: 'visible' },
    { name: '活动详情', path: `/feature-pages/activity-detail/index?id=${encodeURIComponent(a)}`, scope: 'visible' },
    {
      name: '打卡提交',
      path: `/feature-pages/checkin-submit/index?activityId=${encodeURIComponent(a)}`,
      scope: 'visible',
    },
    { name: '打卡详情', path: `/feature-pages/checkin-detail/index?id=${encodeURIComponent(c)}`, scope: 'visible' },
    { name: '打卡编辑', path: `/feature-pages/checkin-edit/index?id=${encodeURIComponent(c)}`, scope: 'visible' },
    { name: '打卡版本', path: `/pages/checkin-versions/index?id=${encodeURIComponent(c)}`, scope: 'visible' },
    {
      name: '个人提醒',
      path: `/pages/personal-reminder/index?activityId=${encodeURIComponent(a)}`,
      scope: 'visible',
    },
    { name: '催办', path: `/pages/nudge/index?activityId=${encodeURIComponent(a)}`, scope: 'visible' },
    {
      name: '内容举报列表',
      path: `/pages/content-reports/index?activityId=${encodeURIComponent(a)}`,
      scope: 'visible',
    },
    { name: '补卡申请', path: `/pages/makeup-apply/index?activityId=${encodeURIComponent(a)}`, scope: 'visible' },
    { name: '补卡规则', path: `/pages/makeup-rule/index?activityId=${encodeURIComponent(a)}`, scope: 'visible' },
    { name: '补卡请求列表', path: '/pages/makeup-requests/index', scope: 'visible' },
    { name: '活动汇总', path: `/feature-pages/summary/index?activityId=${encodeURIComponent(a)}`, scope: 'visible' },
    { name: '导出', path: `/feature-pages/export/index?activityId=${encodeURIComponent(a)}`, scope: 'visible' },
    {
      name: '签到加入',
      path: `/pages/signin-join/index?activityId=${encodeURIComponent(sa)}`,
      scope: 'visible',
    },
  ];

  const skipped = [
    { name: '首页(孤儿)', path: '/pages/home/index', scope: 'orphan' },
    { name: '活动列表(孤儿)', path: '/pages/activities/index', scope: 'orphan' },
    { name: '动态历史(孤儿)', path: '/pages/activity-history/index', scope: 'orphan' },
    { name: '历史分包(孤儿)', path: '/feature-pages/history/index', scope: 'orphan' },
    { name: '活动入口(孤儿)', path: '/pages/activity-entry/index', scope: 'orphan' },
    { name: '我的书本(冻结)', path: '/pages/my-books/index', scope: 'books' },
    { name: '书本推荐(冻结)', path: '/pages/book-recommend/index', scope: 'books' },
    { name: '平台运营(staff)', path: '/pages/platform-ops/index', scope: 'staff' },
  ];

  return { visible, skipped };
}

async function smokeCase(miniProgram, item, fixtures) {
  const started = Date.now();
  if (item.scope !== 'visible') {
    return {
      name: item.name,
      path: item.path,
      scope: item.scope,
      status: 'SKIP',
      reason: item.scope === 'books' ? '书籍入口本期冻结' : item.scope === 'staff' ? '需平台角色' : '当前菜单不可达',
      ms: 0,
    };
  }
  if (item.missingParam) {
    return {
      name: item.name,
      path: item.path,
      scope: item.scope,
      status: 'BLOCKED',
      reason: '缺帮助文章数据',
      ms: Date.now() - started,
    };
  }

  const expected = normalizeRoute(item.path);
  try {
    if (item.auth !== false) {
      await withTimeout(injectSession(miniProgram, fixtures.owner), 8000, 'injectSession');
    }

    // 用 wx 原生导航，避免 automator.reLaunch 在部分页永不 resolve。
    const url = item.path.startsWith('/') ? item.path : `/${item.path}`;
    if (item.tab) {
      await withTimeout(
        miniProgram.callWxMethod('switchTab', { url: url.split('?')[0] }),
        10000,
        `switchTab ${url}`,
      );
    } else {
      await withTimeout(miniProgram.callWxMethod('reLaunch', { url }), 10000, `reLaunch ${url}`);
    }
    await sleep(450);

    let actual = '';
    for (let i = 0; i < 8; i += 1) {
      const current = await withTimeout(miniProgram.currentPage(), 5000, 'currentPage');
      actual = normalizeRoute(current.path);
      if (actual) break;
      await sleep(200);
    }

    let errorText = '';
    // 等页面 loading 结束再读错误态，避免签到等页仍在请求时误判。
    for (let i = 0; i < 10; i += 1) {
      try {
        const current = await withTimeout(miniProgram.currentPage(), 5000, 'currentPage2');
        actual = normalizeRoute(current.path) || actual;
        const pageData = await withTimeout(current.data(), 5000, 'page.data');
        errorText = String(
          (pageData && (pageData.errorText || pageData.error || pageData.loadError)) || '',
        ).trim();
        if (!pageData || pageData.loading !== true) break;
      } catch (_e) {
        /* ignore data probe */
      }
      await sleep(300);
    }

    if (item.auth === false) {
      if (actual !== expected) {
        return {
          name: item.name,
          path: item.path,
          scope: item.scope,
          status: 'FAIL',
          reason: `期望 ${expected} 实际 ${actual}`,
          actual,
          ms: Date.now() - started,
        };
      }
      return {
        name: item.name,
        path: item.path,
        scope: item.scope,
        status: 'PASS',
        actual,
        ms: Date.now() - started,
      };
    }

    if (actual === 'pages/login/index' && expected !== 'pages/login/index') {
      return {
        name: item.name,
        path: item.path,
        scope: item.scope,
        status: 'REDIRECTED',
        reason: '被重定向到登录页（会话未生效或守卫拦截）',
        actual,
        ms: Date.now() - started,
      };
    }

    if (actual !== expected) {
      return {
        name: item.name,
        path: item.path,
        scope: item.scope,
        status: 'FAIL',
        reason: `期望 ${expected} 实际 ${actual}`,
        actual,
        errorText,
        ms: Date.now() - started,
      };
    }

    if (errorText) {
      return {
        name: item.name,
        path: item.path,
        scope: item.scope,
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
      scope: item.scope,
      status: 'PASS',
      actual,
      errorText,
      ms: Date.now() - started,
    };
  } catch (error) {
    return {
      name: item.name,
      path: item.path,
      scope: item.scope,
      status: 'FAIL',
      reason: error && error.message ? error.message : String(error),
      ms: Date.now() - started,
    };
  }
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const report = {
    startedAt: new Date().toISOString(),
    mode: USE_REMOTE ? 'remote' : 'simulator',
    note: '真机需扫码；当前 localApiOverride=127.0.0.1，手机无法直连本机 API，除非改为局域网 IP。',
    fixtures: null,
    results: [],
  };

  console.log(`[vis-uat] connect automator ws://127.0.0.1:${AUTO_PORT}`);
  const miniProgram = CONNECT_ONLY
    ? await automator.connect({ wsEndpoint: `ws://127.0.0.1:${AUTO_PORT}` })
    : await automator.launch({
        cliPath: 'D:\\Software\\微信web开发者工具\\cli.bat',
        projectPath: PROJECT,
        port: AUTO_PORT,
        timeout: 120000,
      });

  try {
    if (USE_REMOTE) {
      console.log('[vis-uat] remote debug — 请在开发者工具/控制台扫码');
      await withTimeout(miniProgram.remote(), 180000, 'remote');
      console.log('[vis-uat] remote connected');
    }

    try {
      report.systemInfo = await withTimeout(miniProgram.systemInfo(), 8000, 'systemInfo');
      console.log('[vis-uat] systemInfo', JSON.stringify(report.systemInfo));
    } catch (error) {
      report.systemInfoError = error && error.message ? error.message : String(error);
      console.log('[vis-uat] systemInfo skipped:', report.systemInfoError);
      try {
        report.systemInfo = await withTimeout(
          miniProgram.callWxMethod('getSystemInfoSync'),
          8000,
          'getSystemInfoSync',
        );
        console.log('[vis-uat] systemInfo(sync)', JSON.stringify(report.systemInfo));
      } catch (_e) {
        /* optional */
      }
    }

    // 部分 IDE 会话连上后首个 currentPage 会挂起，先 reLaunch 唤醒运行时。
    try {
      await withTimeout(
        miniProgram.callWxMethod('reLaunch', { url: '/pages/login/index' }),
        15000,
        'wake reLaunch',
      );
      await sleep(600);
      console.log(
        '[vis-uat] wake route',
        normalizeRoute((await withTimeout(miniProgram.currentPage(), 10000, 'wake page')).path),
      );
    } catch (error) {
      report.wakeError = error && error.message ? error.message : String(error);
      console.log('[vis-uat] wake warn', report.wakeError);
    }

    // 当前后端 NODE_ENV=production，拒绝 local: 登录；改为开发者工具真实 wx.login。
    console.log('[vis-uat] login via DevTools wx.login...');
    const owner = await loginViaDevTools(miniProgram);
    report.loginRoute = normalizeRoute((await miniProgram.currentPage()).path);
    console.log('[vis-uat] logged in as', owner.user && owner.user.id);

    console.log('[vis-uat] seeding fixtures via HTTP with DevTools token...');
    const fixtures = await seedFixtures(owner);
    report.fixtures = {
      groupId: fixtures.groupId,
      planId: fixtures.planId,
      activityId: fixtures.activityId,
      signinActivityId: fixtures.signinActivityId,
      checkinId: fixtures.checkinId,
      userId: fixtures.userId,
      helpArticleId: fixtures.helpArticleId || null,
    };
    console.log('[vis-uat] fixtures', JSON.stringify(report.fixtures));

    await injectSession(miniProgram, fixtures.owner);
    try {
      await withTimeout(miniProgram.switchTab('/pages/circles/index'), 20000, 'post-seed switchTab');
      await sleep(500);
    } catch (error) {
      report.afterInjectError = error && error.message ? error.message : String(error);
      console.log('[vis-uat] post-seed navigate warn', report.afterInjectError);
    }
    try {
      report.afterInjectRoute = normalizeRoute((await miniProgram.currentPage()).path);
    } catch (_e) {
      report.afterInjectRoute = 'unknown';
    }
    console.log('[vis-uat] afterInjectRoute', report.afterInjectRoute);

    const { visible, skipped } = buildCases(fixtures);
    for (const item of [...visible, ...skipped]) {
      console.log(`[vis-uat] >>> ${item.name}`);
      const row = await smokeCase(miniProgram, item, fixtures);
      report.results.push(row);
      console.log(
        `[vis-uat] ${row.status.padEnd(10)} ${row.name}` +
          (row.reason ? ` — ${row.reason}` : '') +
          (row.ms ? ` (${row.ms}ms)` : ''),
      );
    }

    try {
      const shot = path.join(OUT_DIR, `screenshot-${USE_REMOTE ? 'remote' : 'sim'}.png`);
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

  report.finishedAt = new Date().toISOString();
  const counts = report.results.reduce((acc, row) => {
    acc[row.status] = (acc[row.status] || 0) + 1;
    return acc;
  }, {});
  report.counts = counts;
  const outFile = path.join(OUT_DIR, `visible-features-${USE_REMOTE ? 'remote' : 'sim'}.json`);
  fs.writeFileSync(outFile, JSON.stringify(report, null, 2), 'utf8');
  console.log('[vis-uat] wrote', outFile, JSON.stringify(counts));
  if ((counts.FAIL || 0) + (counts.REDIRECTED || 0) > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error('[vis-uat] fatal', error);
  process.exit(2);
});
