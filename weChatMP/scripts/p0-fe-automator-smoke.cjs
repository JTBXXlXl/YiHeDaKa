/**
 * 对照今日 P0 用例做开发者工具系统冒烟（页面可达 + 关键交互壳）。
 * 用法：先 cli auto --auto-port 9420，再 node scripts/p0-fe-automator-smoke.cjs
 */
const fs = require('fs');
const path = require('path');
const automator = require('miniprogram-automator');
const MiniProgram = require('miniprogram-automator/out/MiniProgram').default;

MiniProgram.prototype.checkVersion = async function checkVersionPatched() {
  try {
    const info = await this.send('Tool.getInfo');
    if (!info || !info.SDKVersion || info.SDKVersion === 'dev') return;
  } catch (_error) {
    /* ignore */
  }
};

const PROJECT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(PROJECT, 'docs', 'device-uat-20261217');
const AUTO_PORT = Number(process.env.EASYHE_AUTO_PORT || 9420);
const REPORT = path.join(OUT_DIR, `p0-fe-smoke-20261221.json`);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`timeout ${label} after ${ms}ms`)), ms)),
  ]);
}

function normalizeRoute(route) {
  return String(route || '')
    .replace(/^\//, '')
    .split('?')[0];
}

const PAGES = [
  // 会话 / 登录边界（P0-01/session-isolation 相关可视入口）
  { id: 'P0-LOGIN', name: '登录页', path: '/pages/login/index' },
  { id: 'P0-CIRCLES', name: '圈子 Tab', path: '/pages/circles/index', tab: true },
  { id: 'P0-PROFILE', name: '我的', path: '/pages/profile/index', tab: true },
  { id: 'P0-ACCOUNT', name: '账号与手机', path: '/pages/account/index' },
  { id: 'P0-PROFILE-EDIT', name: '资料编辑', path: '/pages/profile-edit/index' },
  // 写操作恢复相关页（P0-04）
  { id: 'P0-CHECKIN-SUBMIT', name: '打卡提交壳', path: '/feature-pages/checkin-submit/index', expectAny: ['feature-pages/checkin-submit/index', 'pages/login/index', 'pages/circles/index'] },
  { id: 'P0-CHECKIN-EDIT', name: '打卡编辑壳', path: '/feature-pages/checkin-edit/index', expectAny: ['feature-pages/checkin-edit/index', 'pages/login/index', 'pages/circles/index'] },
  { id: 'P0-ACTIVITY-HISTORY', name: '动态历史', path: '/pages/activity-history/index' },
  { id: 'P0-INBOX', name: '消息箱', path: '/pages/inbox/index' },
  // 响应异常后的用户可见面（P0-05：网络页/提醒等仍应可打开）
  { id: 'P0-NOTIFY', name: '提醒通知', path: '/pages/notifications/index' },
  { id: 'P0-HELP', name: '帮助', path: '/pages/help/index' },
  { id: 'P0-GROUP-SEARCH', name: '搜圈', path: '/pages/group-search/index' },
  { id: 'P0-ACTIVITY-ENTRY', name: '活动入口', path: '/pages/activity-entry/index' },
  { id: 'P0-PLAN-LIST', name: '计划列表', path: '/pages/plan-list/index' },
  { id: 'P0-TEMPLATES', name: '模板', path: '/pages/templates/index' },
  { id: 'P0-INVITE', name: '邀请落地壳', path: '/pages/invite/index', expectAny: ['pages/invite/index', 'pages/login/index'] },
];

async function openPage(miniProgram, item) {
  const started = Date.now();
  try {
    if (item.tab) await withTimeout(miniProgram.switchTab(item.path), 20000, `switchTab ${item.path}`);
    else await withTimeout(miniProgram.reLaunch(item.path), 20000, `reLaunch ${item.path}`);
    await sleep(900);
    const page = await withTimeout(miniProgram.currentPage(), 10000, 'currentPage');
    const actual = normalizeRoute(page && page.path);
    const expected = normalizeRoute(item.path);
    const allowed = (item.expectAny || [expected]).map(normalizeRoute);
    const ok = allowed.includes(actual);
    return {
      id: item.id,
      name: item.name,
      path: item.path,
      actual: `/${actual}`,
      status: ok ? (actual === expected ? 'PASS' : 'REDIRECTED') : 'FAIL',
      ms: Date.now() - started,
    };
  } catch (error) {
    return {
      id: item.id,
      name: item.name,
      path: item.path,
      status: 'FAIL',
      error: error && error.message ? error.message : String(error),
      ms: Date.now() - started,
    };
  }
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const startedAt = new Date().toISOString();
  console.log('[p0-smoke] connecting automator...');
  const miniProgram = await withTimeout(
    automator.connect({ wsEndpoint: `ws://127.0.0.1:${AUTO_PORT}` }),
    90000,
    'automator.connect',
  );
  const results = [];
  try {
    const sys = await miniProgram.systemInfo();
    console.log('[p0-smoke] system', sys.platform, sys.SDKVersion);
    for (const item of PAGES) {
      const row = await openPage(miniProgram, item);
      results.push(row);
      console.log(`[${row.status}] ${row.id} ${row.name} -> ${row.actual || row.error || ''}`);
    }
    await miniProgram.reLaunch('/pages/circles/index');
    await sleep(800);
    await miniProgram.screenshot({ path: path.join(OUT_DIR, 'p0-fe-smoke-final-20261221.png') });
  } finally {
    try {
      await miniProgram.disconnect();
    } catch (_error) {
      /* ignore */
    }
  }

  const counts = results.reduce((acc, row) => {
    acc[row.status] = (acc[row.status] || 0) + 1;
    return acc;
  }, {});
  const report = {
    startedAt,
    endedAt: new Date().toISOString(),
    suite: 'p0-fe-automator-smoke',
    relatedDocs: ['docs/archive/records/P0-04-unknown-result-retry.md', 'docs/archive/records/P0-05-response-safety.md', 'tests/session-isolation.spec.cjs'],
    counts,
    results,
  };
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 2));
  console.log('[p0-smoke] counts', counts);
  console.log('[p0-smoke] report', REPORT);
  const failed = (counts.FAIL || 0) > 0;
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error('[p0-smoke] fatal', error);
  process.exit(2);
});
