/* Native WXML/WXSS smoke test. Public API fixtures are confined to DevTools. */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const automator = require('miniprogram-automator');
require('miniprogram-automator/out/MiniProgram').default.prototype.checkVersion = async function () {};
const output = path.resolve(__dirname, '../docs/archive/design/visitor-tour');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const app = await automator.connect({ wsEndpoint: `ws://127.0.0.1:${process.env.EASYHE_AUTO_PORT || 9460}` });
  const errors = [];
  app.on('exception', error => errors.push(String(error.message || error)));
  fs.mkdirSync(output, { recursive: true });
  console.log('Connected; preserving simulator storage');
  const backup = new Map();
  let captured = false;
  try {
    for (const key of (await app.callWxMethod('getStorageInfoSync')).keys) {
      backup.set(key, await app.callWxMethod('getStorageSync', key));
    }
    captured = true;
    console.log('Installing offline public fixtures');
    await app.mockWxMethod('request', function (options) {
      const group = { id: 'visitor-tour-fixture', name: '一起读书，一起成长', description: '每天读一点，在这里记录收获，遇见一起坚持的伙伴。',
        visibility: 'DISCOVERABLE', joinPolicy: 'APPROVAL', status: 'ACTIVE', memberCount: 12, tags: ['阅读', '成长'], ownerNickname: '阅读伙伴' };
      const route = options.url.split('/api/v1')[1]?.split('?')[0];
      const data = route === '/groups/discover/visitor-tour-fixture' ? group
        : { items: route === '/groups/discover' ? [group] : [], total: route === '/groups/discover' ? 1 : 0,
          page: 1, pageSize: 20, ruleVersions: [], metricVersion: 1 };
      return { statusCode: 200, header: {}, data: { code: 'OK', data } };
    });
    await app.evaluate(() => {
      ['easyhe_access_token', 'easyhe_refresh_token', 'easyhe_user', 'easyhe_access_expires_at', 'easyhe_refresh_expires_at',
        'easyhe_appearance_theme', 'easyhe_visitor_tour_v1'].forEach(key => wx.removeStorageSync(key));
      getApp().globalData.applyInjectedSession();
      return true;
    });
    console.log('Opening guest tour with the initial theme');
    await app.switchTab('/pages/profile/index');
    // Existing cached tab components refresh their palette on show.
    await app.callWxMethod('setStorageSync', 'easyhe_appearance_theme', 'grow-together');
    await app.switchTab('/pages/circles/index');
    async function visible(step, filename) {
      for (let i = 0; i < 30; i++) {
        const state = await app.evaluate(() => {
          const stack = getCurrentPages();
          const page = stack[stack.length - 1];
          const component = page.selectComponent('#visitorTour');
          return { path: page.route, visible: component?.data.visible, fallback: component?.data.fallbackMode,
            step: component?.data.step, layout: component?.data.layout, colors: component?.data.colors };
        });
        if (state.visible && state.step === step) {
          assert.equal(state.fallback, false, JSON.stringify(state));
          assert.match(state.colors, /--tour-strong:#55452B/);
          await wait(350);
          await app.screenshot({ path: path.join(output, filename) });
          console.log(`PASS step ${step + 1}: ${state.path}`);
          return;
        }
        await wait(200);
      }
      throw new Error(`Step ${step + 1} did not become visible`);
    }
    async function tapTarget() {
      // Return the RPC before navigation destroys its page execution context.
      await app.evaluate(() => {
        const component = getCurrentPages().slice(-1)[0].selectComponent('#visitorTour');
        if (!component?.data.visible || component.data.fallbackMode) throw new Error('No highlight target');
        setTimeout(() => component.onTarget(), 60);
        return true;
      });
      await wait(1800);
    }
    await visible(0, '01-discover.png');
    await tapTarget();
    await visible(1, '02-open-circle.png');
    await tapTarget();
    await visible(2, '03-leaderboard.png');
    await tapTarget();
    await wait(650);
    assert.equal((await app.currentPage()).path, 'pages/completion-leaderboard/index');
    await (await (await app.currentPage()).$('.tour-continue')).tap();
    await wait(550);
    const guide = await app.currentPage();
    assert.equal(guide.path, 'pages/onboarding-guide/index');
    for (let i = 1; i <= 5; i++) {
      await guide.callMethod('onNext');
      await wait(250);
    }
    assert.equal((await app.callWxMethod('getStorageSync', 'easyhe_visitor_tour_v1')).status, 'COMPLETED');
    await app.switchTab('/pages/circles/index');
    await wait(300);
    assert.equal(await app.evaluate(() => getCurrentPages().at(-1).selectComponent('#visitorTour').data.visible), false);
    assert.deepEqual(errors, []);
    console.log('PASS completed tour stays dismissed after returning to circles');
  } finally {
    try {
      if (captured) {
        for (const key of (await app.callWxMethod('getStorageInfoSync')).keys) {
          if (!backup.has(key)) await app.callWxMethod('removeStorageSync', key);
        }
        for (const [key, value] of backup) await app.callWxMethod('setStorageSync', key, value);
        await app.evaluate(() => { getApp().globalData.applyInjectedSession(); return true; });
        await app.restoreWxMethod('request');
      }
    } finally { await app.disconnect(); }
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
