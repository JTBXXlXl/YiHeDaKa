/* Read-only renderer review. No sign-in, submissions, theme API writes or fixture sessions. */
const fs = require('node:fs');
const path = require('node:path');
const automator = require('miniprogram-automator');
const root = path.resolve(__dirname, '..');
const output = path.join(root, 'docs/archive/design/theme-review-peach-soda/v3');
const config = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
const allRoutes = [...config.pages, ...config.subPackages.flatMap(pkg => pkg.pages.map(route => pkg.root + '/' + route))];
const routes = process.argv.includes('--roots') ? allRoutes.slice(0, 2) : process.argv.includes('--all') ? allRoutes : [
  'pages/circles/index', 'pages/profile/index', 'pages/themes/index', 'pages/login/index',
  'pages/help/index', 'pages/legal/index', 'pages/service-agreement/index', 'pages/privacy-policy/index',
];
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function main() {
  fs.mkdirSync(output, { recursive: true });
  const app = await automator.connect({ wsEndpoint: 'ws://127.0.0.1:' + (process.env.EASYHE_AUTO_PORT || 9450) });
  const previousTheme = await app.callWxMethod('getStorageSync', 'easyhe_appearance_theme');
  const previousPage = await app.currentPage();
  const report = { renderer: 'WeChat DevTools', scope: 'Existing simulator session; missing IDs/auth show actual empty, error or redirect states. No business data was written.', pages: [], comparisons: [] };
  const save = () => fs.writeFileSync(path.join(output, 'renderer-report.json'), JSON.stringify(report, null, 2));
  async function open(route) {
    // Switching to the already-active tab invalidates DevTools' webview metadata.
    await app.evaluate(target => {
      const stack = getCurrentPages();
      const current = stack[stack.length - 1];
      if (current.route === target) {
        current.onShow?.();
      } else if (target === 'pages/profile/index' || target === 'pages/circles/index') {
        wx.switchTab({ url: '/' + target });
      } else if (current.route === 'pages/profile/index' || current.route === 'pages/circles/index') {
        wx.navigateTo({ url: '/' + target });
      } else {
        wx.redirectTo({ url: '/' + target });
      }
      return true;
    }, route);
    await delay(900);
  }
  try {
    for (const [index, route] of routes.entries()) {
      try {
        await app.callWxMethod('setStorageSync', 'easyhe_appearance_theme', 'peach-soda');
        await open(route);
        const page = await app.currentPage();
        const data = await page.data();
        const scene = await app.evaluate(() => {
          const pages = getCurrentPages();
          const scene = pages[pages.length - 1].selectComponent('#appThemeScene');
          return scene ? { peachMode: scene.data.peachMode, artSrc: scene.data.artSrc } : null;
        });
        const screenshot = String(index + 1).padStart(2, '0') + '-' + route.split('/').at(-2) + '.png';
        await app.screenshot({ path: path.join(output, screenshot) });
        report.pages.push({ route, actualRoute: page.path, themeId: data.appThemeId, scene, screenshot, redirected: page.path !== route });
        console.log(`${index + 1}/${routes.length} ${route}: ${page.path === route ? 'rendered' : 'auth/context redirect'}`);
      } catch (error) {
        report.pages.push({ route, error: error.message });
        console.log(route + ': ' + error.message);
        if (/timeout|rawPath/.test(error.message)) throw error;
      }
      save();
    }
    for (const themeId of ['grow-together', 'mint', 'rose', 'peach-soda']) {
      await app.callWxMethod('setStorageSync', 'easyhe_appearance_theme', themeId);
      await open('pages/profile/index');
      const page = await app.currentPage();
      const scene = await app.evaluate(() => {
        const pages = getCurrentPages();
        const component = pages[pages.length - 1].selectComponent('#appThemeScene');
        return component ? { peachMode: component.data.peachMode, artSrc: component.data.artSrc } : null;
      });
      const entry = { themeId, activeTheme: (await page.data()).appThemeId, scene };
      await app.screenshot({ path: path.join(output, themeId + '-profile.png') });
      report.comparisons.push(entry);
      console.log('switch ' + themeId + ': ' + JSON.stringify(entry));
      save();
    }
  } finally {
    try {
      if (previousTheme) await app.callWxMethod('setStorageSync', 'easyhe_appearance_theme', previousTheme);
      else await app.callWxMethod('removeStorageSync', 'easyhe_appearance_theme');
      await open(previousPage.path);
    } finally {
      save();
      await app.disconnect();
    }
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
