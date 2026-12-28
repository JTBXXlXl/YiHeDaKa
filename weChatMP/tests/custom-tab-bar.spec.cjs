const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const themes=require('../.test-build/constants/themes.js');
const themeUtils=require('../.test-build/utils/theme.js');
const root=path.resolve(__dirname,'..');
function instance(tourState){
 let definition;
 const source=ts.transpileModule(fs.readFileSync(path.join(root,'custom-tab-bar/index.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
 const module={exports:{}};
 new Function('require','module','exports','Component',source)(name=>{
  if(name==='../utils/theme')return themeUtils;
  if(name==='../constants/themes')return themes;
  if(name==='../utils/onboarding')return {readTour:()=>tourState,subscribeTour:()=>()=>{}};
  throw new Error('Unexpected dependency: '+name);
 },module,module.exports,value=>{definition=value});
 return {...definition.methods,data:structuredClone(definition.data),setData(patch){Object.assign(this.data,patch)}};
}
test('custom tab selected label and icon follow all 14 themes without resetting the active tab',()=>{
 let stored='lavender';global.wx={getStorageSync:()=>stored};
 const bar=instance();
 for(const theme of themes.APP_THEMES){
  stored=theme.id;
  for(const selected of [0,1]){
   bar.setSelected(selected);
   assert.equal(bar.data.selectedColor,theme.strong,theme.id+' selected text');
   assert.equal(bar.data.selected,selected);
   assert.equal(bar.data.themeId,theme.id);
   const suffix=theme.id==='lavender'?'v4':theme.id;
   assert.equal(bar.data.list[selected].selectedIconPath,`/assets/tab/${selected===0?'group':'user'}-${suffix}-selected.png`);
   assert.ok(fs.existsSync(path.join(root,bar.data.list[selected].selectedIconPath)));
  }
 }
 stored='mint';bar.refreshTheme();assert.equal(bar.data.selectedColor,'#216858');
 stored='oat';bar.refreshTheme();assert.equal(bar.data.selectedColor,'#75604C');
 const template=fs.readFileSync(path.join(root,'custom-tab-bar/index.wxml'),'utf8');
 const styles=fs.readFileSync(path.join(root,'custom-tab-bar/index.wxss'),'utf8');
 assert.match(template,/style="--tab-selected-color:\{\{selectedColor\}\};"/,'bind the component color onto its own root');
 assert.match(styles,/\.tab--active \.tab-text\s*\{[^}]*color:\s*var\(--tab-selected-color,/,'consume the bound color inside the isolated component');
});

test('visitor tour dims and blocks only the circles tab, then releases it after skip or completion',()=>{
 global.wx={getStorageSync:()=>'',switchTab:()=>{switches++}};
 let switches=0;
 const state={status:'ACTIVE',step:0};
 const bar=instance(state);
 bar.setSelected(0);
 assert.equal(bar.data.tourBlocking,true);
 bar.onSwitch({currentTarget:{dataset:{index:1}}});
 assert.equal(switches,0);
 bar.setSelected(1);
 assert.equal(bar.data.tourBlocking,false,'deep-linking to profile must not trap navigation');
 bar.setSelected(0);
 state.step=1;bar.refreshTour();
 assert.equal(bar.data.tourBlocking,false);
 for(const status of ['DISMISSED','COMPLETED']){
  state.status=status;state.step=0;bar.refreshTour();
  assert.equal(bar.data.tourBlocking,false);
 }
 bar.onSwitch({currentTarget:{dataset:{index:1}}});
 assert.equal(switches,1);
});
