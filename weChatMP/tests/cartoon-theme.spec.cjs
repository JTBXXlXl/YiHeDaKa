const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { APP_THEMES, themeStyle } = require('../.test-build/constants/themes.js');
const { PAGE_THEME_SCENES } = require('../.test-build/constants/theme-scenes.js');
const { setTheme, THEME_STORAGE_KEY } = require('../.test-build/utils/theme.js');
const root = path.resolve(__dirname, '..');

test('every shipped route has a real local cartoon scene and a scoped, switchable root', () => {
  const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
  const routes = [...app.pages, ...app.subPackages.flatMap(pkg => pkg.pages.map(page => pkg.root + '/' + page))];
  for (const route of routes) {
    assert.ok(PAGE_THEME_SCENES[route], route + ' scene');
    const template = fs.readFileSync(path.join(root, route + '.wxml'), 'utf8');
    assert.match(template, /class="[^"]*\bpage\b[^"]*\{\{appThemeClass\}\}/, route + ' scoped root');
    if (route === 'pages/login/index') assert.match(template, /src="\{\{appThemeLogin.art\}\}"/, 'login uses dedicated per-theme artwork');
    else assert.match(template, /<theme-scene[^>]* wx:if="\{\{appThemeCategory === 'cartoon'\}\}"/, route + ' cartoon only');
    const art = path.join(root, 'assets/cartoon', PAGE_THEME_SCENES[route].scene + '.jpg');
    assert.ok(fs.statSync(art).size > 1000, route + ' production art');
  }
  const sceneBytes = fs.readdirSync(path.join(root, 'assets/cartoon')).filter(name => name.endsWith('.jpg'))
    .reduce((sum, name) => sum + fs.statSync(path.join(root, 'assets/cartoon', name)).size, 0);
  assert.ok(sceneBytes < 500 * 1024, 'illustrations remain below 500KB combined');
});

test('switching cartoon to simple removes illustration state and restores native tab icon pairs', () => {
  const storage = new Map(); const tabItems = [];
  global.wx = { getStorageSync: key => storage.get(key), setStorageSync: (key, value) => storage.set(key, value), setTabBarItem: item => tabItems.push(item) };
  const page = { route: 'pages/circles/index', data: {}, setData(patch) { Object.assign(this.data, patch); } };
  global.getCurrentPages = () => [page];
  assert.equal(setTheme('grow-together'), true);
  assert.equal(page.data.appThemeCategory, 'cartoon');
  assert.equal(page.data.appThemeClass, 'cartoon-theme cartoon-theme--grow-together');
  assert.equal(page.data.appThemeScene, 'garden');
  assert.match(page.data.appThemeStyle, /--color-button-surface:#F5D985/);
  assert.equal(setTheme('peach-soda'), true);
  assert.equal(page.data.appThemeClass, 'cartoon-theme cartoon-theme--peach-soda');
  assert.match(page.data.appThemeStyle, /--color-button-surface:#FFB7C5/);
  for (const item of tabItems.slice(-2)) for (const key of ['iconPath', 'selectedIconPath']) assert.ok(fs.existsSync(path.join(root, item[key])));
  for (const item of tabItems) for (const key of ['iconPath', 'selectedIconPath']) assert.ok(fs.existsSync(path.join(root, item[key])));
  assert.equal(setTheme('mint'), true);
  assert.equal(page.data.appThemeCategory, 'simple');
  assert.equal(page.data.appThemeClass, '');
  assert.equal(tabItems.at(-1).iconPath, 'assets/tab/user-v4-neutral.png');
  assert.equal(storage.get(THEME_STORAGE_KEY), 'mint');
});

test('grow-together and peach-soda style sheets stay id-scoped', () => {
  const growPaint = fs.readFileSync(path.join(root, 'styles/cartoon.wxss'), 'utf8');
  const growLayout = fs.readFileSync(path.join(root, 'styles/cartoon-layout.wxss'), 'utf8');
  const peach = fs.readFileSync(path.join(root, 'styles/peach-soda.wxss'), 'utf8');
  const themesCss = fs.readFileSync(path.join(root, 'pages/themes/index.wxss'), 'utf8');
  assert.match(growPaint, /\.cartoon-theme--grow-together\s*\{/);
  assert.doesNotMatch(growPaint.replace(/\.cartoon-theme \.cartoon-page-tail[\s\S]*?\}/, ''), /\.cartoon-theme[^-]/);
  assert.match(growLayout, /\.cartoon-theme--grow-together/);
  assert.doesNotMatch(growLayout, /\.cartoon-theme[^-]/);
  assert.match(peach, /\.cartoon-theme--peach-soda/);
  assert.doesNotMatch(peach, /#29251F|#D9C89D|#FFFBEB/);
  assert.match(themesCss, /\.theme-preview--grow-together/);
  assert.match(themesCss, /\.theme-preview--peach-soda/);
  assert.doesNotMatch(themesCss, /\.theme-preview--cartoon\s*\{/);
});

test('category browsing previews without saving and retains all twelve existing simple choices', () => {
  const storage = new Map(); let options;
  global.wx = { getStorageSync: key => storage.get(key), setStorageSync: (key, value) => storage.set(key, value) };
  global.Page = value => { options = value; };
  delete require.cache[require.resolve('../.test-build/pages/themes/index.js')];
  require('../.test-build/pages/themes/index.js');
  const page = { ...options, data: { ...options.data }, setData(patch) { Object.assign(this.data, patch); } };
  page.onShow();
  page.selectCategory({ currentTarget: { dataset: { id: 'simple' } } });
  assert.equal(page.data.themes.length, 12);
  assert.equal(page.data.canApply, true);
  page.selectCategory({ currentTarget: { dataset: { id: 'cartoon' } } });
  assert.deepEqual(page.data.themes.map(item => item.id), ['grow-together', 'peach-soda']);
  assert.equal(page.data.preview.id, 'grow-together');
  assert.equal(page.data.canApply, false);
  assert.equal(storage.size, 0);
  for (const theme of APP_THEMES.filter(item => item.category === 'simple')) assert.doesNotMatch(themeStyle(theme), /--color-theme-outline/);
});
