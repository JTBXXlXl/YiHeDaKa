/* Native visual acceptance. All requests are mocked offline; fixtures live only in DevTools. */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const automator = require('miniprogram-automator');
// The installed DevTools intermittently stalls the SDK's version probe.
// This renderer is pinned to the project's known base library; use getWindowInfo below.
require('miniprogram-automator/out/MiniProgram').default.prototype.checkVersion = async function() {};
const fixtures = require('./lib/peach-visual-fixtures.cjs');
const { APP_THEMES } = require('../.test-build/constants/themes.js');
const { themeData } = require('../.test-build/utils/theme.js');
const { pageThemeScene } = require('../.test-build/constants/theme-scenes.js');
const root = path.resolve(__dirname, '..');
const output = path.join(root, 'docs/archive/design/theme-review-peach-soda/acceptance');
const config = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
const routes = [...config.pages, ...config.subPackages.flatMap(p => p.pages.map(r => p.root + '/' + r))];
assert.deepEqual(Object.keys(fixtures.byRoute).sort(), [...routes].sort(), 'fixture coverage');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const harness = process.argv.includes('--harness');
const only = process.argv.find(arg => arg.startsWith('--only='))?.slice(7).split(',');
const requested = new Set(only ? routes.filter(route => only.includes(route.split('/').at(-2))) : []);
const statesOnly = process.argv.includes('--states-only');
const longPages = new Set(['themes', 'account', 'group-create', 'group-detail', 'group-edit', 'plan-detail',
  'invite-create', 'checkin-versions', 'service-agreement', 'privacy-policy', 'activity-create', 'activity-detail', 'checkin-submit', 'checkin-edit']);
async function main() {
  fs.mkdirSync(output, { recursive: true });
  const app = await automator.connect({ wsEndpoint: 'ws://127.0.0.1:' + (process.env.EASYHE_AUTO_PORT || 9450) });
  const report = { renderer: 'WeChat DevTools native WXML/WXSS', mode: harness ? 'Isolated renderer with byte-identical templates/styles and inert page handlers; not a business behavior test' : 'Offline presentation fixtures; not a backend or permissions test',
    pages: [], variants: [], comparisons: [], exceptions: [] };
  if (only && fs.existsSync(path.join(output, 'report.json'))) {
    const previous = JSON.parse(fs.readFileSync(path.join(output, 'report.json'), 'utf8'));
    report.pages = statesOnly ? previous.pages : previous.pages.filter(entry => !requested.has(entry.route));
    report.variants = previous.variants.filter(entry => !requested.has(entry.route) || statesOnly && entry.state === 'long page bottom');
    report.comparisons = previous.comparisons;
    report.exceptions = previous.exceptions;
  }
  const save = () => {
    report.pages.sort((a, b) => routes.indexOf(a.route) - routes.indexOf(b.route));
    fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  };
  app.on('exception', error => report.exceptions.push(String(error.message || error)));
  if (harness && !await app.evaluate(() => getCurrentPages().length > 0)) {
    await app.evaluate(() => { setTimeout(() => wx.reLaunch({ url: '/pages/circles/index' }), 120); return true; });
    await wait(1200);
  }
  await app.evaluate(() => {
    const storage = {};
    wx.getStorageInfoSync().keys.forEach(key => { storage[key] = wx.getStorageSync(key); });
    const pages = getCurrentPages();
    getApp().globalData.__peachVisualBackup = { storage, route: pages[pages.length - 1].route };
    return true;
  });
  try {
    if (!harness) await app.mockWxMethod('request', function(options) {
      getApp().globalData.__peachBlockedRequests = (getApp().globalData.__peachBlockedRequests || 0) + 1;
      if (options.fail) options.fail({ errMsg: 'request:fail isolated visual fixtures' });
      if (options.complete) options.complete({ errMsg: 'request:fail isolated visual fixtures' });
      return { abort() {} };
    });
    if (!harness) await app.evaluate(() => {
      wx.setStorageSync('easyhe_access_token', 'offline-visual-review-only');
      wx.setStorageSync('easyhe_refresh_token', 'offline-visual-review-only');
      wx.setStorageSync('easyhe_access_expires_at', '2099-01-01T00:00:00.000Z');
      wx.setStorageSync('easyhe_refresh_expires_at', '2099-01-01T00:00:00.000Z');
      wx.setStorageSync('easyhe_user', { id: 'visual-review-user', status: 'ACTIVE', nickname: '小桃', themeId: 'peach-soda' });
      wx.setStorageSync('easyhe_appearance_theme', 'peach-soda');
      getApp().globalData.applyInjectedSession();
      return true;
    });
    async function open(route, themeId = 'peach-soda') {
      if (harness) {
        await app.callWxMethod('setStorageSync', 'easyhe_appearance_theme', themeId);
        const current = await app.currentPage();
        if (current.path !== route) {
          if (route === 'pages/circles/index' || route === 'pages/profile/index') await app.switchTab('/' + route);
          else if (current.path === 'pages/circles/index' || current.path === 'pages/profile/index') await app.navigateTo('/' + route);
          else await app.redirectTo('/' + route);
        }
      } else await app.evaluate(({ route, themeId }) => {
        wx.setStorageSync('easyhe_appearance_theme', themeId);
        // Return the RPC result before navigation destroys its execution context.
        wx.nextTick(() => {
          const stack = getCurrentPages();
          const page = stack[stack.length - 1];
          const url = '/' + route + (route.includes('profile/index') || route.includes('circles/index') ? '' :
            '?id=visual-entity&groupId=visual-group&activityId=visual-activity&planId=visual-plan&userId=visual-review-user&submissionId=visual-checkin&code=visual-invite');
          const options = { url, fail: error => { getApp().globalData.__peachNavError = error.errMsg; } };
          getApp().globalData.__peachNavError = '';
          if (page.route === route) page.onShow?.();
          else if (route === 'pages/circles/index' || route === 'pages/profile/index') wx.switchTab(options);
          else if (page.route === 'pages/circles/index' || page.route === 'pages/profile/index') wx.navigateTo(options);
          else wx.redirectTo(options);
        });
        return true;
      }, { route, themeId });
      await wait(harness ? 100 : 1200);
      let page = await app.currentPage();
      for (let attempt = 0; page.path !== route && attempt < 12; attempt++) {
        await wait(350); page = await app.currentPage();
      }
      if (page.path !== route) console.log('Navigation diagnostic: ' + await app.evaluate(() => getApp().globalData.__peachNavError || 'no native failure callback'));
      assert.equal(page.path, route, 'actual native route');
      const theme = APP_THEMES.find(t => t.id === themeId);
      const scene = pageThemeScene(route, themeId);
      await page.setData({ ...fixtures.common, ...fixtures.byRoute[route], ...themeData(theme),
        appThemeScene: scene.scene, appThemeSceneTitle: scene.title, appThemeSceneSubtitle: scene.subtitle,
        appThemeSceneCompact: !!scene.compact });
      await app.evaluate(() => {
        const stack = getCurrentPages();
        const page = stack[stack.length - 1];
        if (page.route === 'pages/circles/index' || page.route === 'pages/profile/index') {
          // Same device-based layout calculation as the real root page onLoad handlers.
          const windowInfo = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
          const menu = wx.getMenuButtonBoundingClientRect();
          const statusBarHeight = Number(windowInfo.statusBarHeight || 20);
          const navBarHeight = menu.height + Math.max(0, menu.top - statusBarHeight) * 2;
          const searchSize = Math.max(28, Math.min(menu.height, 36));
          page.setData({ statusBarHeight, navBarHeight, navHeight: statusBarHeight + navBarHeight,
            searchSize, searchTop: menu.top - statusBarHeight + (menu.height - searchSize) / 2,
            searchRight: Math.max(12, (windowInfo.windowWidth || 375) - menu.left + 10) });
          page.getTabBar?.()?.refreshTheme?.();
        }
        const overlay = page.selectComponent('#appOverlay');
        if (overlay) overlay.setData({ view: { dialog: null, actions: null, toast: null, loading: null } });
        return true;
      });
      await wait(250);
      return page;
    }
    async function geometry() {
      return JSON.parse(await app.evaluate(() => new Promise(resolve => {
        const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
        const q = wx.createSelectorQuery();
        q.select('.page').boundingClientRect();
        q.selectAll('.card,.form-card,.identity-card,.settings-card,.menu-module,.agreement-body,.record-management,.plan-overview,.result-card').boundingClientRect();
        q.exec(rows => resolve(JSON.stringify({ width: info.windowWidth, height: info.windowHeight,
          page: rows[0], cards: rows[1] || [] })));
      })));
    }
    async function capture(route, name, list, extra = {}) {
      const boxes = await geometry();
      const overflow = boxes.cards.filter(r => r.left < -.75 || r.right > boxes.width + .75)
        .map(r => ({ left: r.left, right: r.right, width: r.width }));
      await app.screenshot({ path: path.join(output, name + '.png') });
      const entry = { route, screenshot: name + '.png', viewport: { width: boxes.width, height: boxes.height },
        pageHeight: boxes.page?.height, cards: boxes.cards.length, horizontalOverflow: overflow, ...extra };
      list.push(entry); save(); return entry;
    }
    const selection = statesOnly ? [] : only ? routes.filter(route => requested.has(route)) : process.argv.includes('--roots') ? routes.slice(0, 2) : routes;
    for (const route of selection) {
      if (only) console.log('Rechecking ' + route);
      const index = routes.indexOf(route) + 1;
      const name = String(index).padStart(2, '0') + '-' + route.split('/').at(-2);
      const page = await open(route);
      await capture(route, name, report.pages);
      if (!process.argv.includes('--roots') && longPages.has(route.split('/').at(-2))) {
        if (route.includes('agreement') || route.includes('privacy-policy')) {
          const scroll = await page.$('.page');
          if (scroll && typeof scroll.scrollTo === 'function') await scroll.scrollTo(0, 99999);
        } else await app.evaluate(() => { wx.pageScrollTo({ scrollTop: 99999, duration: 0 }); return true; });
        await wait(120);
        await capture(route, name + '-bottom', report.variants, { state: 'long page bottom' });
      }
      console.log(`${index}/${routes.length} ${route}: captured`);
    }
    if (!process.argv.includes('--roots')) {
      const variants = [
        ['pages/group-members/index', 'members-applications', { showApplicationsSheet: true, applicationsTotal: 1, applicationsLoading: false, applicationsError: '',
          applications: [{ id: 'visual-applicant', displayName: '春日读书', avatarInitial: '春', userId: 'visual-applicant' }] }],
        ['pages/inbox/index', 'inbox-selection', { selecting: true, selectedIds: ['visual-message-0'],
          items: fixtures.byRoute['pages/inbox/index'].items.map((item, i) => ({ ...item, selected: i === 0 })) }],
        ['pages/plan-create/index', 'plan-calendar', { showCalendar: true, calendarYear: 2026, calendarMonth: 12, draftDate: '2026-12-24',
          calendarDays: [{ date: '', day: '' }, { date: '', day: '' }, ...Array.from({ length: 31 }, (_, i) => ({ date: '2026-12-' + String(i + 1).padStart(2, '0'), day: i + 1 }))] }],
        ['pages/plan-detail/index', 'plan-edit', { editing: true, editName: '21天阅读计划', editGoal: '每天阅读半小时，写下读书收获。',
          editStartDateText: '2026/12/01', editEndDate: '2026-12-31', editEndDateText: '2026/12/31' }],
        ['pages/invite-create/index', 'invite-result', { resultVisible: true, resultReveal: true, invite: { id: 'visual-invite' }, activeShareMethod: 'card',
          cardReady: true, expiresLabel: '2026/12/31', maxUsesLabel: '20 次' }],
        ['pages/invite-create/index', 'invite-picker', { showDaysPicker: true, draftDaysValue: [2] }],
        ['feature-pages/checkin-detail/index', 'checkin-comments', { showInteractionSheet: true, interactionTab: 'comment', listHasItems: true,
          interactionItems: [{ id: 'visual-comment', avatarInitial: '晨', authorLabel: '晨读的风', timeLabel: '今天 10:30', content: '每天一点进步，一起加油！',
            isReview: false, hidden: false, hasMedia: false, replies: [] }] }],
        ['pages/group-search/index', 'search-empty', { items: [], searched: true }],
        ['pages/account/index', 'account-error', { error: '暂时无法读取账号信息，请稍后重试。' }],
        ['pages/circles/index', 'circles-one', { items: fixtures.groups.slice(0, 1), previewItems: fixtures.groups.slice(0, 1) }],
        ['pages/circles/index', 'circles-two', { items: fixtures.groups.slice(0, 2), previewItems: fixtures.groups.slice(0, 2) }],
        ['pages/circles/index', 'circles-four', { items: [...fixtures.groups, { ...fixtures.groups[0], id: 'visual-fourth', name: '春日书屋' }],
          previewItems: [...fixtures.groups, { ...fixtures.groups[0], id: 'visual-fourth', name: '春日书屋' }] }],
        ['pages/circles/index', 'circles-scroll', { mineScrollable: true,
          previewItems: [...fixtures.groups, { ...fixtures.groups[0], id: 'visual-fourth', name: '春日书屋' }, { ...fixtures.groups[1], id: 'visual-fifth', name: '朗读小组' }] }],
      ];
      for (const [route, name, patch] of variants.filter(entry => !only || requested.has(entry[0]))) {
        const page = await open(route); await page.setData(patch); await wait(150);
        await capture(route, name, report.variants, { state: name });
        console.log('variant ' + name + ': captured');
      }
    }
    for (const themeId of only ? [] : ['grow-together', 'mint', 'rose']) {
      await open('pages/profile/index', themeId);
      await capture('pages/profile/index', themeId + '-profile', report.comparisons, { themeId });
    }
    report.blockedRequests = await app.evaluate(() => getApp().globalData.__peachBlockedRequests || 0);
    report.finished = true; save();
  } finally {
    try {
      await app.evaluate(() => {
        const app = getApp(); const backup = app.globalData.__peachVisualBackup;
        if (backup) {
          wx.getStorageInfoSync().keys.forEach(key => { if (!(key in backup.storage)) wx.removeStorageSync(key); });
          Object.keys(backup.storage).forEach(key => wx.setStorageSync(key, backup.storage[key]));
          app.globalData.applyInjectedSession?.();
          setTimeout(() => wx.switchTab({ url: '/' + (['pages/circles/index', 'pages/profile/index'].includes(backup.route) ? backup.route : 'pages/circles/index') }), 120);
          delete app.globalData.__peachVisualBackup;
        }
        return true;
      });
      await wait(500);
    } finally {
      if (!harness) await app.restoreWxMethod('request');
      save(); await app.disconnect();
    }
  }
}
main().catch(error => { console.error(error.stack || error); process.exit(1); });
