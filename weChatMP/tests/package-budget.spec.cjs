const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {isIgnored,measure}=require('../scripts/package-source-report.cjs');
const app=require('../app.json'),config=require('../project.config.json');
const {APP_THEMES}=require('../.test-build/constants/themes.js');
const {themeImages}=require('../.test-build/constants/theme-images.js');
const {themeLogin}=require('../.test-build/constants/theme-login.js');
const {themeIcons}=require('../.test-build/constants/theme-icons.js');
const {PAGE_THEME_SCENES}=require('../.test-build/constants/theme-scenes.js');
const root=path.resolve(__dirname,'..');
test('all 39 routes remain registered with unchanged URLs; both tab roots and login stay in main',()=>{
 const routes=[...app.pages,...app.subPackages.flatMap(p=>p.pages.map(n=>p.root+'/'+n))];
 assert.equal(new Set(routes).size,39);assert.deepEqual([...routes].sort(),Object.keys(PAGE_THEME_SCENES).sort());
 for(const route of ['pages/circles/index','pages/profile/index','pages/login/index'])assert.ok(app.pages.includes(route));
 for(const route of routes)for(const ext of ['ts','wxml','wxss','json']){
  const file=route+'.'+ext;assert.ok(fs.existsSync(path.join(root,file)),file);assert.equal(isIgnored(file,config),false,file+' must be packaged');
 }
 for(const p of app.subPackages)assert.ok(app.pages.every(route=>!route.startsWith(p.root+'/')),'subpackage contains no main or tab page');
});
test('all dynamically selected theme images, scenes, navigation icons and shared components survive filtering',()=>{
 const resources=new Set(['/assets/brand-logo.png','/assets/cartoon/trail.svg']);
 for(const t of APP_THEMES){
  for(const p of [...Object.values(themeImages(t.id)),...Object.values(themeIcons(t.id)),themeLogin(t.id).art])resources.add(p);
  for(const name of ['group','user']){
   resources.add(`/assets/tab/${name}-${t.category==='cartoon'?t.id:'v4'}-neutral.png`);
   resources.add(`/assets/tab/${name}-${t.id==='lavender'?'v4':t.id}-selected.png`);
  }
 }
 for(const scene of Object.values(PAGE_THEME_SCENES))resources.add('/assets/cartoon/'+scene.scene+'.jpg');
 for(const file of resources){assert.ok(fs.existsSync(path.join(root,file)),file);assert.equal(isIgnored(file.slice(1),config),false,file);}
 for(const component of Object.values(app.usingComponents))for(const ext of ['ts','json','wxml','wxss'])assert.equal(isIgnored(component.slice(1)+'.'+ext,config),false);
});
test('the final dependency graph has no unresolved or prohibited cross-package static imports',()=>{
 const graph=require('../docs/theme-asset-packaging/current/dependencies.json');
 const modules=new Map(graph.modules.map(m=>[m.id,m]));
 const owner=file=>app.subPackages.find(p=>file.startsWith(p.root+'/'))?.root||'main';
 for(const m of graph.modules){assert.ok(!m.buildError,m.buildError);for(const dep of m.deps||[]){
  assert.ok(!dep.error,dep.error);if(!dep.moduleId||!dep.path||dep.from!=='file')continue;
  const target=modules.get(dep.moduleId);if(!target)continue;
  const a=owner(m.path),b=owner(target.path);assert.ok(b==='main'||a===b,`${m.path} cannot import ${target.path} from another package`);
  assert.equal(isIgnored(target.path,config),false,'reachable dependency is not excluded: '+target.path);
 }}
 const report=require('../docs/theme-asset-packaging/current/report.json');
 assert.ok(report.localPreparedBudgetPass);assert.ok(report.afterMainPreparedBytes<report.limitBytes);
});
test('a parser build failure cannot be mistaken for an empty unused module',()=>{
 assert.throws(()=>measure({modules:[{path:'pages/circles/index.js',deps:[],buildError:'missing TypeScript transform'}],files:[]},app,config),/missing TypeScript transform/);
});
test('runtime code and shared global WXSS are never manually excluded from packaging',()=>{
 const runtime=['app.ts','app.wxss','utils/page-requests.ts','utils/account-page.ts','utils/qrcode-draw.ts'];
 for(const file of runtime)assert.equal(isIgnored(file,config),false,file);
 for(const rule of config.packOptions.ignore)assert.ok(!(/^(pages|feature-pages|components|utils|services|stores|constants|styles)\//.test(rule.value)),rule.value);
 assert.ok(config.packOptions.include.some(r=>r.type==='file'&&r.value==='app.wxss'));
 assert.ok(config.packOptions.include.some(r=>r.type==='folder'&&r.value==='styles'));
 assert.equal(config.setting.ignoreDevUnusedFiles,false);
});

test('live assets stay within budget and both guide entries retain the shared buddy',()=>{
 const graph=require('../docs/theme-asset-packaging/current/dependencies.json');
 const current=measure(graph,app,config);
 assert.ok(current.preparedPackages.main<2*1024*1024,current.preparedPackages.main);
 for(const file of current.files)assert.ok(!file.path.startsWith('assets/brand/'),file.path);
 const buddy='components/guide-buddy/index';
 for(const entry of ['pages/onboarding-guide/index','components/visitor-tour/index']){
  assert.equal(require('../'+entry+'.json').usingComponents['guide-buddy'],'/'+buddy);
  assert.ok(graph.modules.find(m=>m.path===entry+'.json')?.deps.some(d=>d.path===buddy+'.json'),entry);
 }
 for(const ext of ['js','json','wxml','wxss'])assert.ok(current.files.some(f=>f.path===buddy+'.'+ext&&f.package==='main'),ext);
 assert.equal(PAGE_THEME_SCENES['pages/onboarding-guide/index'].scene,'guide');
});
