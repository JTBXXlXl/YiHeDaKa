const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
const baseline=JSON.parse(fs.readFileSync(path.join(root,'tmp/theme-placeholders-before.json'),'utf8'));
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex');
const changed=Object.keys(baseline).filter(file=>hash(file)!==baseline[file]).map(file=>file.replaceAll('\\','/'));
const unexpected=changed.filter(file=>!(/^(pages|feature-pages)\/[^/]+\/index\.wxml$/.test(file)||
 ['pages/book-create/index.wxss','feature-pages/activity-create/index.wxss','utils/theme.ts',
  'components/media-preview/index.ts','components/media-preview/index.wxml','components/media-preview/index.wxss'].includes(file)));
assert.deepEqual(unexpected,[],'no unrelated existing source files changed');
const unchangedBusiness=Object.keys(baseline).filter(file=>/^(pages|feature-pages|services|stores)[\\/]/.test(file)&&file.endsWith('.ts'));
assert.ok(unchangedBusiness.every(file=>hash(file)===baseline[file]),'all page, service and store TypeScript is unchanged');
const assets=Object.keys(baseline).filter(file=>file.startsWith('assets\\')||file.startsWith('assets/'));
assert.ok(assets.every(file=>hash(file)===baseline[file]),'existing assets are unchanged');
const app=JSON.parse(fs.readFileSync(path.join(root,'app.json'),'utf8'));
const routes=[...app.pages,...app.subPackages.flatMap(p=>p.pages.map(n=>p.root+'/'+n))];
const handlers=text=>[...text.matchAll(/(?:bind|catch)[\w:]*="[^"]*"/g)].map(m=>m[0]).sort();
const controls=text=>[...text.matchAll(/<(?:button|input|textarea|picker|switch|checkbox|radio)\b[^>]*>/g)].map(m=>m[0].replace(/\s+/g,' ')).sort();
for(const route of routes){
 const old=fs.readFileSync(path.join(root,'tmp/peach-visual-harness',route+'.wxml'),'utf8');
 const now=fs.readFileSync(path.join(root,route+'.wxml'),'utf8');
 assert.deepEqual(handlers(now),handlers(old),route+' event bindings unchanged');
 assert.deepEqual(controls(now),controls(old),route+' business controls unchanged');
 for(const ext of ['wxml','wxss','json'])assert.equal(fs.readFileSync(path.join(root,route+'.'+ext),'utf8'),fs.readFileSync(path.join(root,'tmp/theme-placeholder-harness',route+'.'+ext),'utf8'),route+' final native harness matches source');
}
let assetBytes=0;const {APP_THEMES}=require('../.test-build/constants/themes.js');const {themeImages}=require('../.test-build/constants/theme-images.js');
for(const theme of APP_THEMES)for(const src of Object.values(themeImages(theme.id)))assetBytes+=fs.statSync(path.join(root,src)).size;
const report={registeredPages:routes.length,unchangedRegisteredPageHandlersAndControls:routes.length,
 unchangedPageServiceStoreTypeScriptFiles:unchangedBusiness.length,unchangedExistingAssets:assets.length,
 changedExistingFiles:changed,unexpectedChanges:unexpected,themes:APP_THEMES.length,placeholderAssets:APP_THEMES.length*4,placeholderBytes:assetBytes,finalHarnessMatchesSource:true};
fs.writeFileSync(path.join(root,'docs/archive/design/theme-placeholders/isolation.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
