/* Actual WeChat renderer smoke: existing session, no login, seed records or backend mutations. */
const fs = require('node:fs');
const path = require('node:path');
const automator = require('miniprogram-automator');
const root = path.resolve(__dirname, '..');
const output = path.join(root, 'docs/archive/design/theme-review-grow-together/implementation');
const appConfig = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
const routes = [...appConfig.pages, ...appConfig.subPackages.flatMap(pkg => pkg.pages.map(page => pkg.root + '/' + page))];
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function openPage(app, route) {
  // Repeated reLaunch crashes the current DevTools webview metadata service.
  // switchTab clears the old stack; navigateTo uses the normal in-app lifecycle.
  if (route === 'pages/circles/index') {
    await app.callWxMethod('switchTab', { url: '/pages/profile/index' });
    await delay(250);
  }
  await app.callWxMethod('switchTab', { url: '/pages/circles/index' });
  await delay(250);
  if (route === 'pages/profile/index') await app.callWxMethod('switchTab', { url: '/' + route });
  else if (route !== 'pages/circles/index') await app.callWxMethod('navigateTo', { url: '/' + route });
  await delay(400);
  return app.currentPage();
}
async function main() {
  fs.mkdirSync(output, { recursive: true });
  const app = await automator.connect({ wsEndpoint: `ws://127.0.0.1:${process.env.EASYHE_AUTO_PORT || 9450}` });
  const previous = await app.callWxMethod('getStorageSync', 'easyhe_appearance_theme');
  const results = []; const errors = [];
  app.on('exception', error => errors.push(String(error.message || error)));
  try {
    await app.callWxMethod('setStorageSync', 'easyhe_appearance_theme', 'grow-together');
    for (const [index, route] of routes.entries()) {
      try {
        await app.callWxMethod('setStorageSync', 'easyhe_appearance_theme', 'grow-together');
        const page = await openPage(app, route);
        await page.waitFor(250);
        const data = await page.data();
        const current = await app.currentPage();
        const rootElement = await page.$('.cartoon-theme');
        // DevTools automator cannot find app-level global components by tag selector.
        const art = await app.evaluate(() => {
          const pages = getCurrentPages();
          const component = pages[pages.length - 1].selectComponent('#appThemeScene');
          return component ? { scene: component.data.scene } : null;
        });
        const name = `${String(index + 1).padStart(2, '0')}-${route.split('/').at(-2)}.png`;
        await app.screenshot({ path: path.join(output, name) });
        results.push({ route, actualRoute: current.path, category: data.appThemeCategory, scene: data.appThemeScene,
          rootVisible: !!rootElement, sceneVisible: !!art, screenshot: name,
          ok: current.path === route && data.appThemeCategory === 'cartoon' && !!rootElement && !!art });
        fs.writeFileSync(path.join(output, 'renderer-report.json'), JSON.stringify({ renderer: 'WeChat DevTools', records: 'existing session / missing-context states; no authenticated business-flow claim', results, errors }, null, 2));
        console.log(`${index + 1}/${routes.length} ${route}: ${JSON.stringify(results.at(-1))}`);
      } catch (error) { results.push({ route, ok: false, error: error.message }); console.log(`${route}: ${error.message}`); }
    }
    await app.callWxMethod('setStorageSync', 'easyhe_appearance_theme', 'mint');
    const simple = await openPage(app, 'pages/profile/index');
    await simple.waitFor(200);
    const simpleData = await simple.data();
    await app.screenshot({ path: path.join(output, 'simple-profile.png') });
    results.push({ route: 'simple-profile', ok: simpleData.appThemeCategory === 'simple' && !(await simple.$('#appThemeScene')) });
    fs.writeFileSync(path.join(output, 'renderer-report.json'), JSON.stringify({ renderer: 'WeChat DevTools', records: 'guest / missing-context states; no authenticated business-flow claim', results, errors }, null, 2));
    if (results.some(result => !result.ok)) process.exitCode = 1;
  } finally {
    fs.writeFileSync(path.join(output, 'renderer-report.json'), JSON.stringify({ renderer: 'WeChat DevTools', records: 'existing session / missing-context states; no authenticated business-flow claim', results, errors }, null, 2));
    if (previous) await app.callWxMethod('setStorageSync', 'easyhe_appearance_theme', previous);
    else await app.callWxMethod('removeStorageSync', 'easyhe_appearance_theme');
    await app.callWxMethod('switchTab', { url: '/pages/circles/index' });
    await app.disconnect();
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
