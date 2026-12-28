/* Read-only layout review. Uses existing simulator data; never submits forms. */
const fs = require('node:fs');
const path = require('node:path');
const automator = require('miniprogram-automator');
const delay = ms => new Promise(r => setTimeout(r, ms));
const out = path.resolve(__dirname, '../docs/archive/design/theme-review-grow-together/full-layout-review');
async function main() {
  fs.mkdirSync(out, { recursive: true });
  const app = await automator.connect({ wsEndpoint: 'ws://127.0.0.1:9450' });
  try {
    const token = await app.callWxMethod('getStorageSync', 'easyhe_access_token');
    const user = await app.callWxMethod('getStorageSync', 'easyhe_user');
    async function read(url) {
      const res = await fetch('http://127.0.0.1:3000/api/v1' + url, { headers: { authorization: 'Bearer ' + token } });
      const json = await res.json();
      return res.ok ? json.data : null;
    }
    const groups = await read('/groups/mine?page=1&pageSize=100');
    const group = groups?.items?.find(g => g.name === '武侯读书') || groups?.items?.[0];
    const groupId = group?.id || '';
    const activities = groupId ? await read('/activities?page=1&pageSize=30&groupId=' + groupId) : null;
    const activity = activities?.items?.find(a => a.status === 'PUBLISHED') || activities?.items?.[0];
    const records = groupId && user?.id ? await read(`/groups/${groupId}/members/${user.id}/checkins?page=1&pageSize=20`) : null;
    const record = records?.items?.[0];
    const plans = groupId ? await read(`/groups/${groupId}/plans?page=1&pageSize=20`) : null;
    const queries = {
      'group-detail': { id: groupId }, 'group-edit': { id: groupId },
      'group-members': { groupId }, 'plan-list': { groupId }, 'plan-create': { groupId },
      'plan-detail': { id: plans?.items?.[0]?.id || '' }, 'completion-leaderboard': { groupId },
      'member-checkins': { groupId, userId: user?.id || '' },
      'member-checkin-detail': { groupId, submissionId: record?.submissionId || '' },
      'personal-reminder': { activityId: activity?.id || '' },
      'activity-create': { groupId }, 'activity-detail': { id: activity?.id || '' },
      'checkin-submit': { activityId: activity?.id || '' },
      'checkin-detail': { id: record?.submissionId || '' },
      'checkin-edit': { id: record?.submissionId || '' },
      'checkin-versions': { id: record?.submissionId || '' },
      'invite-create': { type: 'GROUP', id: groupId },
    };
    const config = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../app.json'), 'utf8'));
    const routes = [...config.pages, ...config.subPackages.flatMap(p => p.pages.map(r => p.root + '/' + r))];
    // A fresh connection per route avoids stale webview handles in DevTools.
    const start = Number(process.argv[2] || 0), end = start + 1;
    const reportPath = path.join(out, 'review.json');
    const report = fs.existsSync(reportPath) ? JSON.parse(fs.readFileSync(reportPath, 'utf8')) : {};
    for (const route of routes.slice(start, end)) {
      const name = route.split('/')[1];
      try {
        await app.reLaunch('/pages/circles/index');
        await delay(300);
        if (route === 'pages/profile/index') await app.reLaunch('/' + route);
        else if (route !== 'pages/circles/index') {
          const params = new URLSearchParams(queries[name] || {}).toString();
          await app.callWxMethod('navigateTo', { url: '/' + route + (params ? '?' + params : '') });
        }
        await delay(600);
        const page = await app.currentPage();
        if (page.path !== route) throw new Error('Redirected to ' + page.path);
        for (let i = 0; i < 8 && (await page.data()).loading; i++) await delay(150);
        const data = await page.data();
        let scrollTop = 180;
        if (name === 'group-create' || name === 'group-edit') {
          const cover = await app.evaluate(() => new Promise(resolve => { const q = wx.createSelectorQuery(); q.select('.cover-panel').boundingClientRect(); q.exec(r => resolve(r[0])); }));
          if (cover) scrollTop = Math.max(0, cover.top - 120);
        }
        await app.callWxMethod('pageScrollTo', { scrollTop, duration: 0 });
        await delay(80);
        await app.screenshot({ path: path.join(out, name + '.png') });
        const boxes = await app.evaluate(() => new Promise(resolve => {
          const q = wx.createSelectorQuery();
          q.selectAll('.card,.form-card,.list-card,.content-card,.guide-card,.detail-hero').boundingClientRect();
          q.exec(resolve);
        }));
        report[route] = { category: data.appThemeCategory, errorState: Boolean(data.error || data.loadFailed), renderedCards: boxes?.[0]?.length || 0, screenshot: name + '.png' };
        if (name === 'group-create' || name === 'group-edit') {
          report[route].cover = await app.evaluate(() => new Promise(resolve => { const q = wx.createSelectorQuery(); q.select('.cover-preview-wrap').boundingClientRect(); q.exec(r => resolve(r[0] ? { width:r[0].width, height:r[0].height } : null)); }));
          console.log('Cover: ' + JSON.stringify(report[route].cover));
        }
        if (name === 'group-search') {
          await app.callWxMethod('pageScrollTo', { scrollTop: 620, duration: 0 });
          await delay(120);
          await app.screenshot({ path: path.join(out, 'group-search-actions.png') });
        }
        console.log(name + ': ' + (report[route].errorState ? 'error/empty state' : 'rendered'));
      } catch (e) { report[route] = { error: e.message }; console.log(name + ': ' + e.message); }
      fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
    }
  } finally { await app.disconnect(); }
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
