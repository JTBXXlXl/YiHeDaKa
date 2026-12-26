const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {APP_THEMES}=require('../.test-build/constants/themes.js');
const {applyPageTheme}=require('../.test-build/utils/theme.js');
const {themeSceneArt}=require('../.test-build/constants/theme-art.js');
const {themeRuntimeAssets,literalRuntimeAssets}=require('../scripts/lib/theme-runtime-assets.cjs');
const {isIgnored,isExplicitlyIncluded}=require('../scripts/package-source-report.cjs');
const app=require('../app.json'),config=require('../project.config.json');
const routes=[...app.pages,...app.subPackages.flatMap(p=>p.pages.map(page=>p.root+'/'+page))];

test('every theme/page combination resolves packaged scenes, icons, login art and four defaults',()=>{
  const assets=new Set(themeRuntimeAssets());
  let combinations=0;
  for(const theme of APP_THEMES)for(const route of routes){
    const page={route,data:{},setData(patch){Object.assign(this.data,patch)}};
    applyPageTheme(page,theme);
    assert.equal(page.data.appThemeId,theme.id,route);
    assert.ok(page.data.appThemeStyle.includes('--color-primary'),route);
    const art=[...Object.values(page.data.appThemeImages),...Object.values(page.data.appThemeIcons),page.data.appThemeLogin.art];
    if(theme.category==='cartoon')art.push(themeSceneArt(page.data.appThemeScene,theme.id));
    for(const src of art){
      const file=src.slice(1);
      assert.ok(assets.has(file),`${theme.id} ${route}: ${src}`);
      assert.equal(isExplicitlyIncluded(file,config),true,file);
      assert.equal(isIgnored(file,config),false,file);
    }
    combinations++;
  }
  assert.equal(combinations,546);
});

test('literal assets in controllers, components, templates and styles are retained too',()=>{
  for(const file of literalRuntimeAssets()){
    assert.ok(fs.existsSync(file),file);
    assert.equal(isExplicitlyIncluded(file,config),true,file);
    assert.equal(isIgnored(file,config),false,file);
  }
});

test('every global WXSS import is present, explicitly retained and recursively resolves',()=>{
  const path=require('node:path'),seen=new Set();
  function visit(file){
    if(seen.has(file))return;
    seen.add(file);
    assert.equal(isIgnored(file,config),false,file);
    assert.equal(isExplicitlyIncluded(file,config),true,file);
    const css=fs.readFileSync(file,'utf8');
    for(const [,dependency]of css.matchAll(/@import\s+["']([^"']+)["']/g))visit(path.posix.normalize(path.posix.join(path.posix.dirname(file),dependency)));
  }
  visit('app.wxss');
  assert.ok(seen.has('styles/peach-soda-v3.wxss'));
  assert.ok(seen.has('styles/cartoon.wxss'));
  assert.ok(seen.has('styles/v4-core.wxss'));
  assert.equal(config.setting.minified,true);
  assert.equal(config.setting.minifyWXML,true);
  assert.equal(config.setting.minifyWXSS,true);
});
