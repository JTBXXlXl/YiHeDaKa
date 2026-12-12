/**
 * M12–M15 开发者工具 / 真机自动化冒烟（对照 device-uat 清单）。
 * 默认跑模拟器；传 --remote 时会打印真机调试二维码并等待扫码。
 */
const fs = require('fs');
const path = require('path');
const automator = require('miniprogram-automator');
const MiniProgram = require('miniprogram-automator/out/MiniProgram').default;

// 新版开发者工具偶发不回 SDKVersion，跳过 automator 内置版本门禁。
MiniProgram.prototype.checkVersion = async function checkVersionPatched() {
  try {
    const info = await this.send('Tool.getInfo');
    const sdk = info && info.SDKVersion;
    if (!sdk || sdk === 'dev') return;
  } catch (_error) {
    // ignore version probe failures
  }
};

const PROJECT = path.resolve(__dirname, '..');
const CLI = 'D:\\Software\\微信web开发者工具\\cli.bat';
const OUT_DIR = path.join(PROJECT, 'docs', 'device-uat-20261118');
const AUTO_PORT = Number(process.env.EASYHE_AUTO_PORT || 9420);
const USE_REMOTE = process.argv.includes('--remote');
const CONNECT_ONLY = process.argv.includes('--connect');
const GROUP_ID = process.env.EASYHE_UAT_GROUP_ID || '';
const ACTIVITY_ID = process.env.EASYHE_UAT_ACTIVITY_ID || '';

const PAGES = [
  { id: 1, name: '登录页', path: '/pages/login/index' },
  { id: 2, name: '圈子 Tab', path: '/pages/circles/index' },
  { id: 2, name: '搜索圈', path: '/pages/group-search/index' },
  { id: 3, name: '创建圈', path: '/pages/group-create/index' },
  { id: 4, name: '活动入口', path: '/pages/activity-entry/index' },
  { id: 4, name: '我的页', path: '/pages/profile/index' },
  { id: 5, name: '计划列表', path: '/pages/plan-list/index' },
  { id: 7, name: '打卡提交', path: '/feature-pages/checkin-submit/index', query: ACTIVITY_ID ? `activityId=${encodeURIComponent(ACTIVITY_ID)}` : '', requires: 'EASYHE_UAT_ACTIVITY_ID' },
  { id: 8, name: '动态历史', path: '/pages/activity-history/index' },
  { id: 11, name: '圈子管理', path: '/feature-pages/group-manage/index', query: GROUP_ID ? `id=${encodeURIComponent(GROUP_ID)}` : '', requires: 'EASYHE_UAT_GROUP_ID' },
  { id: 12, name: '完成榜', path: '/pages/completion-leaderboard/index', query: GROUP_ID ? `groupId=${encodeURIComponent(GROUP_ID)}` : '', requires: 'EASYHE_UAT_GROUP_ID' },
  { id: 13, name: '圈主统计', path: '/pages/completion-stats/index' },
  { id: 13, name: '导出页', path: '/feature-pages/export/index', query: ACTIVITY_ID ? `activityId=${encodeURIComponent(ACTIVITY_ID)}` : '', requires: 'EASYHE_UAT_ACTIVITY_ID' },
  { id: 14, name: '提醒/通知', path: '/pages/notifications/index' },
];

function ensureOut() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
}

async function launchOrConnect() {
  if (CONNECT_ONLY) {
    return automator.connect({ wsEndpoint: `ws://127.0.0.1:${AUTO_PORT}` });
  }
  return automator.launch({
    cliPath: CLI,
    projectPath: PROJECT,
    port: AUTO_PORT,
    timeout: 120000,
  });
}

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`timeout ${label} after ${ms}ms`)), ms),
    ),
  ]);
}

async function smokePage(miniProgram, item) {
  const started = Date.now();
  if (item.requires && !item.query) {
    return { checklistId: item.id, name: item.name, path: item.path, ok: false, status: 'BLOCKED', error: `missing ${item.requires}`, ms: Date.now() - started };
  }
  try {
    // app.json tabBar 仅 circles / profile
    const isTab =
      item.path === '/pages/circles/index' || item.path === '/pages/profile/index';
    const target = item.query ? `${item.path}?${item.query}` : item.path;
    const page = await withTimeout(
      isTab ? miniProgram.switchTab(item.path) : miniProgram.reLaunch(target),
      25000,
      item.path,
    );
    await page.waitFor(400);
    const current = await withTimeout(miniProgram.currentPage(), 10000, 'currentPage');
    const route = current.path || page.path;
    const expectedRoute = item.path.replace(/^\//, '');
    const actualRoute = String(route || '').replace(/^\//, '');
    return {
      checklistId: item.id,
      name: item.name,
      path: target,
      ok: actualRoute === expectedRoute,
      status: actualRoute === expectedRoute ? 'PASS' : 'REDIRECTED',
      route,
      ...(actualRoute === expectedRoute ? {} : { error: `expected ${expectedRoute}, got ${actualRoute}` }),
      ms: Date.now() - started,
    };
  } catch (error) {
    return {
      checklistId: item.id,
      name: item.name,
      path: item.path,
      ok: false,
      status: 'FAIL',
      error: error && error.message ? error.message : String(error),
      ms: Date.now() - started,
    };
  }
}

async function main() {
  ensureOut();
  const report = {
    startedAt: new Date().toISOString(),
    mode: USE_REMOTE ? 'remote' : 'simulator',
    apiHint: 'development uses config/local-api.override.ts',
    results: [],
  };

  console.log(`[device-uat] launching automator (remote=${USE_REMOTE})...`);
  const miniProgram = await launchOrConnect();
  try {
    if (USE_REMOTE) {
      console.log('[device-uat] starting remote debug — scan QR in DevTools/console with phone');
      await miniProgram.remote();
      console.log('[device-uat] remote connected');
    }

    const systemInfo = await miniProgram.systemInfo();
    report.systemInfo = {
      platform: systemInfo.platform,
      system: systemInfo.system,
      version: systemInfo.version,
      SDKVersion: systemInfo.SDKVersion,
      brand: systemInfo.brand,
      model: systemInfo.model,
    };
    console.log('[device-uat] systemInfo', JSON.stringify(report.systemInfo));

    for (const item of PAGES) {
      const row = await smokePage(miniProgram, item);
      report.results.push(row);
      console.log(
        `[device-uat] #${row.checklistId} ${row.name}: ${row.status} (${row.ms}ms)` +
          (row.error ? ` — ${row.error}` : ''),
      );
    }

    try {
      const shot = path.join(OUT_DIR, `screenshot-${USE_REMOTE ? 'remote' : 'sim'}.png`);
      await withTimeout(miniProgram.screenshot({ path: shot }), 15000, 'screenshot');
      report.screenshot = shot;
      console.log('[device-uat] screenshot', shot);
    } catch (error) {
      report.screenshotError = error && error.message ? error.message : String(error);
      console.log('[device-uat] screenshot skip', report.screenshotError);
    }
  } finally {
    try {
      // --connect 时只断开 WS，避免 Tool.close 关掉正在用的 IDE 项目窗。
      if (CONNECT_ONLY) await miniProgram.disconnect();
      else await miniProgram.close();
    } catch (_e) {
      // ignore
    }
  }

  report.finishedAt = new Date().toISOString();
  report.passed = report.results.filter((r) => r.ok).length;
  report.failed = report.results.filter((r) => !r.ok).length;
  report.blocked = report.results.filter((r) => r.status === 'BLOCKED').length;
  report.redirected = report.results.filter((r) => r.status === 'REDIRECTED').length;
  const outFile = path.join(OUT_DIR, `automator-${USE_REMOTE ? 'remote' : 'sim'}.json`);
  fs.writeFileSync(outFile, JSON.stringify(report, null, 2), 'utf8');
  console.log(`[device-uat] wrote ${outFile} passed=${report.passed} failed=${report.failed}`);
  if (report.failed > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error('[device-uat] fatal', error);
  process.exit(2);
});
