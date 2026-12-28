/**
 * Open/attach WeChat DevTools simulator and exercise all onboarding content:
 * 1) visitor tour (search → first public circle → ranking / skip)
 * 2) logged-in practice room (5 guide steps + local choices)
 */
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const cp = require('node:child_process');
const assert = require('node:assert/strict');
const automator = require('miniprogram-automator');
require('miniprogram-automator/out/MiniProgram').default.prototype.checkVersion = async function () {};

const root = path.resolve(__dirname, '..');
const runId = Date.now().toString(36);
const harness = process.env.NATIVE_TOUR_HARNESS || path.join(root, 'tmp', 'visitor-tour-native-' + runId);
const out = path.join(root, 'docs', 'archive', 'design', 'visitor-tour', 'guide-all-' + runId);
const cli = 'D:/Software/微信web开发者工具/cli.bat';
const TOUR_KEY = 'easyhe_visitor_tour_v1';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const report = {
  runId,
  renderer: 'WeChat DevTools native simulator',
  checkpoints: [],
  practice: [],
  exceptions: [],
  status: 'RUNNING',
};
let app = null;
let autoPort = Number(process.env.AUTO_PORT || 0);
let fixturePort = 0;

function log(...v) {
  console.log(new Date().toISOString(), ...v);
}
function save() {
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
}

const group = {
  id: 'visitor-circle',
  name: '一起读书，一起成长',
  description: '每天读一点，记录收获，遇见一起坚持的伙伴。',
  visibility: 'DISCOVERABLE',
  joinPolicy: 'APPROVAL',
  status: 'ACTIVE',
  memberCount: 12,
  tags: ['阅读', '成长'],
  ownerNickname: '阅读伙伴',
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  let data = { items: [], total: 0, page: 1, pageSize: 20, businessDate: '2026-12-28', ruleVersions: [], metricVersion: 1 };
  if (url.pathname === '/api/v1/groups/discover') data = { ...data, items: [group], total: 1 };
  else if (url.pathname === '/api/v1/groups/discover/visitor-circle') data = group;
  else if (url.pathname === '/api/v1/me/onboarding-guide') {
    data = { currentGuideVersion: 1, guideVersion: 0, guideStatus: 'PENDING', shouldShow: true };
  } else if (url.pathname.startsWith('/api/v1/me/')) {
    data = { id: 'guide-user', nickname: '练习用户', themeId: 'grow-together' };
  } else if (!url.pathname.startsWith('/api/v1/groups/discover')) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ code: 'OK', data: null }));
    return;
  }
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ code: 'OK', data }));
});

function runCli(args) {
  return new Promise((resolve, reject) => {
    const command =
      "& '" +
      cli.replaceAll("'", "''") +
      "' " +
      args.map((s) => "'" + s.replaceAll("'", "''") + "'").join(' ');
    const child = cp.spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
      windowsHide: true,
    });
    let output = '';
    child.stdout.on('data', (d) => {
      output += d;
      process.stdout.write(d);
    });
    child.stderr.on('data', (d) => {
      output += d;
      process.stdout.write(d);
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('CLI timeout: ' + output.slice(-1000)));
    }, 180000);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error('CLI exit ' + code + ': ' + output.slice(-1000)));
      const match = output.match(/"autoPort"\s*:\s*(\d+)/);
      if (match) autoPort = Number(match[1]);
      resolve(output);
    });
  });
}

function prepareHarness() {
  if (!process.env.NATIVE_TOUR_HARNESS) {
    fs.mkdirSync(harness, { recursive: true });
    for (const name of [
      'assets',
      'components',
      'config',
      'constants',
      'custom-tab-bar',
      'feature-pages',
      'pages',
      'services',
      'stores',
      'styles',
      'typings',
      'utils',
    ]) {
      fs.cpSync(path.join(root, name), path.join(harness, name), { recursive: true });
    }
    for (const name of ['app.ts', 'app.json', 'app.wxss', 'sitemap.json', 'tsconfig.json']) {
      if (fs.existsSync(path.join(root, name))) fs.copyFileSync(path.join(root, name), path.join(harness, name));
    }
  }
  const fixtureBase = 'http://127.0.0.1:' + fixturePort + '/api/v1';
  let env = fs.readFileSync(path.join(harness, 'config/env.ts'), 'utf8');
  env = env.replace(/export const SERVER_API_BASE = .*;/, 'export const SERVER_API_BASE = ' + JSON.stringify(fixtureBase) + ';');
  fs.writeFileSync(path.join(harness, 'config/env.ts'), env);
  fs.writeFileSync(
    path.join(harness, 'config/local-api.override.ts'),
    'export const localApiOverride: string | null = ' + JSON.stringify(fixtureBase) + ';\n',
  );
  const config = JSON.parse(fs.readFileSync(path.join(root, 'project.config.json'), 'utf8'));
  config.projectname = process.env.NATIVE_TOUR_HARNESS
    ? JSON.parse(fs.readFileSync(path.join(harness, 'project.config.json'), 'utf8')).projectname
    : '新手引导全量验收-' + runId;
  config.setting.urlCheck = false;
  config.setting.compileHotReLoad = false;
  config.condition = { miniprogram: { list: [] } };
  fs.writeFileSync(path.join(harness, 'project.config.json'), JSON.stringify(config, null, 2));
  report.harness = harness;
  report.fixturePort = fixturePort;
  report.projectname = config.projectname;
  save();
}

async function compileNative() {
  await new Promise((resolve, reject) => {
    cp.execFile(
      'python',
      [path.join(__dirname, 'lib/visitor-tour-desktop.py'), JSON.parse(fs.readFileSync(path.join(harness, 'project.config.json'), 'utf8')).projectname],
      { windowsHide: true },
      (e, stdout, stderr) => {
        if (stdout) process.stdout.write(stdout);
        e ? reject(new Error(stderr || e.message)) : resolve();
      },
    );
  });
  await wait(8000);
}

async function connectAutomator() {
  let lastConnectError;
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      try {
        await app?.disconnect();
      } catch (_) {}
      app = await automator.connect({ wsEndpoint: 'ws://127.0.0.1:' + autoPort });
      app.on('exception', (e) => {
        report.exceptions.push(String(e.message || e));
        save();
      });
      return app;
    } catch (error) {
      lastConnectError = error;
      log('Automator connect retry', attempt, String(error.message || error));
      await wait(2000 * attempt);
    }
  }
  throw lastConnectError || new Error('Failed to connect automator on port ' + autoPort);
}

async function ensureConnected() {
  try {
    await app.evaluate(() => true);
    return;
  } catch (error) {
    log('Automator lost, reconnecting', String(error.message || error));
    await connectAutomator();
  }
}

async function launch() {
  if (process.env.AUTO_PORT) {
    autoPort = Number(process.env.AUTO_PORT);
    log('Attaching to existing automator port', autoPort);
  } else {
    try {
      await runCli(['quit']);
    } catch (_) {
      /* IDE may already be closed. */
    }
    await wait(1500);
    await runCli(['open', '--project', harness, '--trust-project']);
    // 9471 is the proven DevTools automator port in this workspace.
    await runCli(['auto', '--project', harness, '--auto-port', '9471', '--trust-project']);
    if (!autoPort) autoPort = 9471;
  }
  // Initial open usually auto-compiles; force compile when the window is ready.
  try {
    await compileNative();
  } catch (error) {
    log('compile click skipped', String(error.message || error));
    await wait(5000);
  }
  await connectAutomator();
  report.autoPort = autoPort;
  save();
  log('Connected', harness, 'port', autoPort);
}

async function state() {
  const json = await app.evaluate(() => {
    const pages = getCurrentPages();
    const p = pages[pages.length - 1];
    const c = p?.selectComponent('#visitorTour');
    const a = getApp();
    if (!a?.globalData) return JSON.stringify({ starting: true });
    if (!a.globalData.__guideAllBoot) a.globalData.__guideAllBoot = Date.now() + '-' + Math.random();
    return JSON.stringify({
      path: p?.route,
      boot: a.globalData.__guideAllBoot,
      storage: wx.getStorageSync('easyhe_visitor_tour_v1'),
      auth: p?.data?.isAuthenticated,
      loading: p?.data?.loading,
      error: p?.data?.error,
      items: p?.data?.items?.length,
      canView: p?.data?.canView,
      guide: p?.data
        ? {
            stepIndex: p.data.stepIndex,
            completed: p.data.completed,
            practice: p.data.practice,
            title: p.data.current?.title,
            choices: p.data.choices,
            saving: p.data.saving,
            error: p.data.error,
          }
        : null,
      tour: c
        ? {
            visible: c.data.visible,
            step: c.data.step,
            busy: c.data.busy,
            fallback: c.data.fallbackMode,
            title: c.data.title,
            body: c.data.body,
            layout: c.data.layout,
          }
        : null,
    });
  });
  return JSON.parse(json);
}

async function ready() {
  let last;
  for (let i = 0; i < 80; i++) {
    try {
      last = await state();
      if (last.path && last.boot) return last;
    } catch (e) {
      last = { starting: true, message: e.message };
    }
    await wait(350);
  }
  throw new Error('Simulator did not finish startup: ' + JSON.stringify(last));
}

async function checkpoint(name, predicate) {
  let s;
  for (let i = 0; i < 40; i++) {
    try {
      await ensureConnected();
      s = await state();
    } catch (error) {
      await ensureConnected();
      s = await state();
    }
    if (predicate(s)) {
      await wait(250);
      const shot = path.join(out, name + '.png');
      try {
        await app.screenshot({ path: shot });
      } catch (error) {
        log('screenshot skipped', name, String(error.message || error));
      }
      report.checkpoints.push({ name, shot, ...s });
      save();
      log('PASS', name, s.path, s.tour?.title || s.guide?.title || '');
      return s;
    }
    await wait(250);
  }
  throw new Error(name + ' failed: ' + JSON.stringify(s));
}

async function nativeTap(selector) {
  // Prefer in-simulator event dispatch: native desktop clicks fail when multiple
  // DevTools windows overlap or DPI mapping drifts.
  const before = await state();
  if (selector === '.tour-target') {
    assert.ok(before.tour?.visible, 'tour target must be visible before continue');
    await app.evaluate(() => {
      const page = getCurrentPages().slice(-1)[0];
      if (typeof page.onTourTarget === 'function') page.onTourTarget();
      else page.selectComponent('#visitorTour')?.onTarget();
      return true;
    });
  } else if (selector === '.tour-skip') {
    await app.evaluate(() => {
      const tour = getCurrentPages().slice(-1)[0].selectComponent('#visitorTour');
      tour.onSkip();
      return true;
    });
  } else {
    await pageTap(selector);
  }
  await wait(800);
  const after = await state();
  log('TAP', selector, before.path, '->', after.path);
  return after;
}

async function pageTap(selector) {
  const page = await app.currentPage();
  const el = await page.$(selector);
  assert.ok(el, 'element missing: ' + selector);
  await el.tap();
  await wait(500);
}

async function choosePracticeOption(index) {
  await app.evaluate((optionIndex) => {
    const page = getCurrentPages().slice(-1)[0];
    page.selectOption({ currentTarget: { dataset: { index: optionIndex } } });
    return true;
  }, index);
  await wait(300);
}

async function resetTour() {
  await ensureConnected();
  await app.reLaunch('/pages/circles/index');
  await wait(1000);
  await ready();
  await app.evaluate(() => {
    const page = getCurrentPages().slice(-1)[0];
    if (typeof page.resetVisitorTourForTest === 'function') page.resetVisitorTourForTest();
    return true;
  });
  await wait(600);
  return ready();
}

async function runVisitorTourFinish() {
  // Full 7-step path: browse 1-3 → ranking continue → practice 4-7 → COMPLETED
  await resetTour();
  await checkpoint('01-search-entry', (s) => s.path === 'pages/circles/index' && s.tour?.visible && s.tour.step === 0 && !s.tour.fallback);
  await nativeTap('.tour-target');
  await checkpoint('02-circle-card', (s) => s.path === 'pages/group-search/index' && s.tour?.visible && s.tour.step === 1);
  await nativeTap('.tour-target');
  await checkpoint('03-ranking-entry', (s) => s.path === 'pages/group-detail/index' && s.tour?.visible && s.tour.step === 2);
  await nativeTap('.tour-target');
  await checkpoint('04-ranking-continue', (s) => s.path === 'pages/completion-leaderboard/index' && s.storage?.status === 'ACTIVE' && s.storage?.step === 3);
  await pageTap('.tour-continue');
  await checkpoint('05-practice-join', (s) => s.path === 'pages/onboarding-guide/index' && s.guide?.practice && s.guide.stepIndex === 1 && s.guide.title === '加入圈子');
  await pageTap('.guide-primary');
  await checkpoint('06-practice-plan', (s) => s.guide?.stepIndex === 2 && s.guide.title === '添加计划');
  await choosePracticeOption(1);
  await pageTap('.guide-primary');
  await checkpoint('07-practice-activity', (s) => s.guide?.stepIndex === 3 && s.guide.title === '创建活动');
  await choosePracticeOption(2);
  await pageTap('.guide-primary');
  await checkpoint('08-practice-checkin', (s) => s.guide?.stepIndex === 4 && s.guide.title === '完成第一次打卡');
  await choosePracticeOption(1);
  await pageTap('.guide-primary');
  await checkpoint('09-practice-done', (s) => s.guide?.completed === true);
  await pageTap('.guide-primary');
  await wait(1000);
  await checkpoint('10-tour-completed', (s) => s.storage?.status === 'COMPLETED');
  await ensureConnected();
  try {
    await app.switchTab('/pages/circles/index');
  } catch (_) {
    await ensureConnected();
    await app.reLaunch('/pages/circles/index');
  }
  await checkpoint('11-completed-no-tour', (s) => s.path === 'pages/circles/index' && s.storage?.status === 'COMPLETED' && !s.tour?.visible);
  report.practice.push({
    path: 'visitor-7-step',
    steps: ['搜索', '公开圈子', '排行', '加入圈子', '添加计划', '创建活动', '提交打卡', '完成'],
  });
  save();
}

async function runVisitorTourSkip() {
  await resetTour();
  await checkpoint('12-skip-start', (s) => s.tour?.visible && s.tour.step === 0);
  await nativeTap('.tour-target');
  await checkpoint('13-before-skip', (s) => s.tour?.visible && s.tour.step === 1);
  await nativeTap('.tour-skip');
  await checkpoint('14-skipped', (s) => s.storage?.status === 'DISMISSED' && !s.tour?.visible);
  await app.switchTab('/pages/circles/index');
  await checkpoint('15-skipped-return', (s) => s.storage?.status === 'DISMISSED' && !s.tour?.visible);
}

async function runHelpPracticeRoom() {
  // Help-entry practice room (no visitor flag): welcome → 4 actions → exit without putGuide
  await app.reLaunch('/pages/help/index');
  await wait(800);
  await app.navigateTo('/pages/onboarding-guide/index?practice=1');
  await checkpoint('16-help-welcome', (s) => s.path === 'pages/onboarding-guide/index' && s.guide?.practice && s.guide.stepIndex === 0 && s.guide.title === '欢迎使用 EasyHe');
  await pageTap('.guide-primary');
  await checkpoint('17-help-join', (s) => s.guide?.stepIndex === 1 && s.guide.title === '加入圈子');
  await pageTap('.guide-primary');
  await checkpoint('18-help-plan', (s) => s.guide?.stepIndex === 2 && s.guide.title === '添加计划');
  await choosePracticeOption(1);
  await pageTap('.guide-primary');
  await checkpoint('19-help-activity', (s) => s.guide?.stepIndex === 3 && s.guide.title === '创建活动');
  await choosePracticeOption(2);
  await pageTap('.guide-primary');
  await checkpoint('20-help-checkin', (s) => s.guide?.stepIndex === 4 && s.guide.title === '完成第一次打卡');
  await choosePracticeOption(1);
  await pageTap('.guide-primary');
  await checkpoint('21-help-done', (s) => s.guide?.completed === true);
  report.practice.push({
    path: 'help-practice-room',
    steps: ['欢迎', '加入圈子', '添加计划', '创建活动', '提交打卡', '完成'],
    final: (await state()).guide,
  });
  save();
  await pageTap('.guide-primary');
  await wait(1000);
  await checkpoint('22-help-exit', (s) => s.path !== 'pages/onboarding-guide/index');
}

async function main() {
  fs.mkdirSync(out, { recursive: true });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  fixturePort = server.address().port;
  prepareHarness();
  await launch();
  await ready();
  await runVisitorTourFinish();
  await runVisitorTourSkip();
  await runHelpPracticeRoom();
  assert.deepEqual(report.exceptions, []);
  report.status = 'PASSED';
  save();
  log('ALL GUIDE CHECKS PASSED', out);
  try {
    await app.disconnect();
  } catch (_) {}
  server.close();
}

main().catch(async (e) => {
  report.status = 'FAILED';
  report.lastError = String(e.stack || e);
  save();
  console.error(e);
  try {
    await app?.disconnect();
  } catch (_) {}
  server.close();
  process.exitCode = 1;
});
