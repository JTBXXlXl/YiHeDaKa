/* Read-only visual review using the existing local simulator session and records. */
const fs = require('node:fs');
const path = require('node:path');
const automator = require('miniprogram-automator');
const out = path.resolve(__dirname, '../docs/archive/design/theme-review-grow-together/layout-refinement');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function main() {
  fs.mkdirSync(out, { recursive: true });
  const app = await automator.connect({ wsEndpoint: 'ws://127.0.0.1:9450' });
  const reportPath = path.join(out, 'measurements.json');
  const checks = fs.existsSync(reportPath) ? JSON.parse(fs.readFileSync(reportPath, 'utf8')) : [];
  try {
    const token = await app.callWxMethod('getStorageSync', 'easyhe_access_token');
    const user = await app.callWxMethod('getStorageSync', 'easyhe_user');
    if (!token || !user?.id) throw new Error('Existing simulator login required.');
    async function read(url) {
      const response = await fetch('http://127.0.0.1:3000/api/v1' + url, { headers: { authorization: 'Bearer ' + token } });
      const result = await response.json();
      if (!response.ok || result.code !== 'OK') throw new Error('Read failed: ' + url.split('?')[0] + ' ' + response.status);
      return result.data;
    }
    const groups = await read('/groups/mine?page=1&pageSize=100');
    const group = groups.items.find(item => item.name === '武侯读书') || groups.items.find(item => item.myRole === 'OWNER');
    if (!group) throw new Error('A manageable existing group is required.');
    const activities = await read('/activities?page=1&pageSize=30&groupId=' + encodeURIComponent(group.id));
    const activity = activities.items.find(item => item.status === 'PUBLISHED') || activities.items[0];
    const records = await read(`/groups/${encodeURIComponent(group.id)}/members/${encodeURIComponent(user.id)}/checkins?page=1&pageSize=20`);
    const record = records.items[0];
    const targets = [
      ['account', 'pages/account/index', '.info-module', '.module-title'],
      ['member-checkins', `pages/member-checkins/index?groupId=${group.id}&userId=${user.id}`, '.list-module', '.list-title'],
      ['group-create', 'pages/group-create/index', '.cover-panel', '.cover-preview-wrap'],
      ['group-edit', `pages/group-edit/index?id=${group.id}`, '.cover-panel', '.cover-preview-wrap'],
      ['plans', `pages/plan-list/index?groupId=${group.id}`, '.plan-row', '.plan-name'],
      ['leaderboard', `pages/completion-leaderboard/index?groupId=${group.id}`, '.board-card', '.board-title'],
      ...(activity ? [['activity', `feature-pages/activity-detail/index?id=${activity.id}`, '.checkin-action-module', '.field-help']] : []),
      ...(record ? [['checkin', `feature-pages/checkin-detail/index?id=${record.submissionId}`, '.section-header', '.section-action']] : []),
    ];
    await app.callWxMethod('setStorageSync', 'easyhe_appearance_theme', 'grow-together');
    const selected = process.argv[2];
    if (selected === 'circles') {
      await app.reLaunch('/pages/circles/index'); await delay(500);
      await app.screenshot({ path: path.join(out, 'circles.png') });
      return;
    }
    for (const [name, route, containerSelector, itemSelector] of targets.filter(item => !selected || item[0] === selected)) {
      try {
        await app.callWxMethod('switchTab', { url: '/pages/circles/index' });
        await delay(250);
        await app.callWxMethod('navigateTo', { url: '/' + route });
        await delay(800);
        const page = await app.currentPage();
        if (page.path !== route.split('?')[0]) throw new Error('Unexpected route: ' + page.path);
        await app.callWxMethod('pageScrollTo', { scrollTop: 0, duration: 0 });
        await delay(100);
        for (let i = 0; i < 10 && (await page.data()).loading; i++) await delay(200);
        const boxes = await app.evaluate((selectors) => new Promise(resolve => {
          const query = wx.createSelectorQuery();
          selectors.forEach(selector => query.select(selector).boundingClientRect());
          query.exec(resolve);
        }), [containerSelector, itemSelector]);
        if (!boxes?.[0] || !boxes?.[1]) throw new Error('Review target not rendered');
        const check = { page: name, category: (await page.data()).appThemeCategory, insetX: Math.round(boxes[1].left - boxes[0].left), insetY: Math.round(boxes[1].top - boxes[0].top), width: boxes[1].width, height: boxes[1].height };
        await app.callWxMethod('pageScrollTo', { scrollTop: Math.max(0, boxes[0].top - 125), duration: 0 });
        await delay(120);
        await app.screenshot({ path: path.join(out, name + '.png') });
        const previous = checks.findIndex(item => item.page === name);
        if (previous >= 0) checks.splice(previous, 1);
        checks.push(check); console.log(JSON.stringify(check));
      } catch (error) { checks.push({ page: name, error: error.message }); console.log(name + ': ' + error.message); }
      fs.writeFileSync(path.join(out, 'measurements.json'), JSON.stringify(checks, null, 2));
    }
  } finally { await app.disconnect(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
