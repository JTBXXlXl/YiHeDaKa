/* Build an isolated native renderer: real templates/styles/components, inert page handlers. */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const output = path.resolve(root, process.env.EASYHE_VISUAL_OUTPUT || 'tmp/peach-visual-harness');
const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
const routes = [...app.pages, ...app.subPackages.flatMap(p => p.pages.map(r => p.root + '/' + r))];
const defaults = JSON.parse(fs.readFileSync(path.join(root, 'tmp/peach-page-defaults.json'), 'utf8'));
const fixtures = require('./lib/peach-visual-fixtures.cjs');
const { themeData } = require('../.test-build/utils/theme.js');
const { APP_THEMES } = require('../.test-build/constants/themes.js');
const { pageThemeScene } = require('../.test-build/constants/theme-scenes.js');
const theme = APP_THEMES.find(t => t.id === 'peach-soda');
fs.mkdirSync(output, { recursive: true });
for (const dir of ['assets', 'styles']) fs.cpSync(path.join(root, dir), path.join(output, dir), { recursive: true });
// Registered pages also import styles from older, unregistered page directories.
for (const dir of ['pages', 'feature-pages']) fs.cpSync(path.join(root, dir), path.join(output, dir), {
  recursive: true, filter: file => fs.statSync(file).isDirectory() || file.endsWith('.wxss'),
});
for (const dir of ['components', 'custom-tab-bar']) {
  fs.cpSync(path.join(root, dir), path.join(output, dir), { recursive: true,
    filter: file => fs.statSync(file).isDirectory() || /\.(?:json|wxml|wxss)$/.test(file) });
}
for (const dir of ['components', 'utils', 'constants', 'stores', 'services', 'config']) {
  fs.cpSync(path.join(root, '.test-build', dir), path.join(output, dir), { recursive: true });
}
const ts = require('typescript');
fs.writeFileSync(path.join(output, 'custom-tab-bar/index.js'), ts.transpileModule(
  fs.readFileSync(path.join(root, 'custom-tab-bar/index.ts'), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText);
fs.copyFileSync(path.join(root, 'app.wxss'), path.join(output, 'app.wxss'));
fs.writeFileSync(path.join(output, 'app.json'), JSON.stringify(app, null, 2));
fs.writeFileSync(path.join(output, 'sitemap.json'), '{"rules":[{"action":"allow","page":"*"}]}');
fs.writeFileSync(path.join(output, 'project.config.json'), JSON.stringify({
  appid: JSON.parse(fs.readFileSync(path.join(root, 'project.config.json'), 'utf8')).appid,
  projectname: '蜜桃汽水-隔离视觉验收', compileType: 'miniprogram',
  miniprogramRoot: './', libVersion: '3.17.6', setting: { es6: true, urlCheck: false, minified: false },
}, null, 2));
fs.writeFileSync(path.join(output, 'app.js'), `
const {installAppTheme}=require('./utils/theme');
installAppTheme();
App({globalData:{visualHarness:true},onLaunch(){
  wx.setStorageSync('easyhe_appearance_theme','peach-soda');
  wx.request=function(options){if(options.fail)options.fail({errMsg:'Offline visual harness'});return {abort(){}}};
}});
`);
for (const route of routes) {
  fs.mkdirSync(path.dirname(path.join(output, route)), { recursive: true });
  for (const ext of ['wxml', 'wxss', 'json']) {
    const file = route + '.' + ext;
    fs.copyFileSync(path.join(root, file), path.join(output, file));
    assert.equal(fs.readFileSync(path.join(output, file), 'utf8'), fs.readFileSync(path.join(root, file), 'utf8'));
  }
  const data = { ...defaults[route], ...fixtures.common, ...fixtures.byRoute[route], ...themeData(theme),
    statusBarHeight: 44, navBarHeight: 44, navHeight: 88, searchTop: 50, searchRight: 120, searchSize: 32 };
  const scene = pageThemeScene(route, theme.id);
  Object.assign(data, { appThemeScene: scene.scene, appThemeSceneTitle: scene.title, appThemeSceneSubtitle: scene.subtitle,
    appThemeSceneCompact: !!scene.compact });
  const template = fs.readFileSync(path.join(root, route + '.wxml'), 'utf8');
  const handlers = [...new Set([...template.matchAll(/(?:bind|catch)[\w:]*="([A-Za-z_]\w*)"/g)].map(m => m[1]))];
  const options = handlers.filter(name => !['onLoad', 'onShow', 'onHide', 'onUnload'].includes(name))
    .map(name => JSON.stringify(name) + ':function(){}').join(',');
  const tabLifecycle = route === 'pages/circles/index' || route === 'pages/profile/index'
    ? `if(this.getTabBar){const bar=this.getTabBar();if(bar&&bar.setSelected)bar.setSelected(${route === 'pages/profile/index' ? 1 : 0});}` : '';
  fs.writeFileSync(path.join(output, route + '.js'), `Page({data:${JSON.stringify(data)},${options ? options + ',' : ''}onShow(){${tabLifecycle}}});`);
}
console.log('Built isolated native renderer for ' + routes.length + ' pages. All WXML/WXSS/JSON copied byte-for-byte; page business handlers are inert.');
