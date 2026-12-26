/* Native rendering only. The isolated project has inert business handlers. */
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const automator=require('miniprogram-automator');
require('miniprogram-automator/out/MiniProgram').default.prototype.checkVersion=async()=>{};
const { APP_THEMES }=require('../.test-build/constants/themes.js');
const { themeData }=require('../.test-build/utils/theme.js');
const { pageThemeScene }=require('../.test-build/constants/theme-scenes.js');
const fixtures=require('./lib/peach-visual-fixtures.cjs');
const out=path.resolve(__dirname,'../docs/theme-placeholders/native');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function main(){
 fs.mkdirSync(out,{recursive:true});
 const app=await automator.connect({wsEndpoint:'ws://127.0.0.1:9452'});
 const report={renderer:'WeChat native WXML/WXSS',scope:'Isolated real presentation templates and components; no backend operations',screenshots:[],exceptions:[],finished:false};
 const save=()=>fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));
 app.on('exception',e=>report.exceptions.push(String(e.message||e)));
 async function open(route,theme){
   await app.evaluate(id=>{wx.setStorageSync('easyhe_appearance_theme',id);return true},theme.id);
   let current=await app.currentPage();
   if(current.path!==route){
     if(['pages/profile/index','pages/circles/index'].includes(route))await app.switchTab('/'+route);
     else if(['pages/profile/index','pages/circles/index'].includes(current.path))await app.navigateTo('/'+route);
     else await app.redirectTo('/'+route);
   }
   current=await app.currentPage();assert.equal(current.path,route);
   const scene=pageThemeScene(route,theme.id);
   await current.setData({...fixtures.common,...fixtures.byRoute[route],...themeData(theme),
     appThemeScene:scene.scene,appThemeSceneTitle:scene.title,appThemeSceneSubtitle:scene.subtitle,appThemeSceneCompact:!!scene.compact});
   return current;
 }
 async function capture(name){
   await wait(250);
   await app.screenshot({path:path.join(out,name+'.png')});
   report.screenshots.push(name+'.png');save();console.log(name+': captured');
 }
 try{
   let page=await open('pages/placeholder-gallery/index',APP_THEMES[0]);
   await wait(1000);
   const probes=await page.data();
   assert.deepEqual(probes.failedAssets,[],'all placeholder assets must decode in WeChat');
   assert.equal(new Set(probes.loadedAssets).size,56,'all 56 placeholders loaded');
   report.decodedAssets=56;
   for(const theme of APP_THEMES){
     await page.setData(themeData(theme));await wait(120);
     const state=JSON.parse(await app.evaluate(()=>{const p=getCurrentPages().at(-1);return JSON.stringify({broken:p.selectComponent('#brokenImage').data,real:p.selectComponent('#realImage').data,empty:p.selectComponent('#emptyMedia').data})}));
     assert.equal(state.broken.status,'error');assert.equal(state.real.status,'ready');
     assert.equal(state.real.src,'/assets/brand-logo.png');
     assert.ok(state.broken.fallbackSrc.includes('/'+theme.id+'/'));
     assert.ok(state.empty.fallbackSrc.includes('/'+theme.id+'/'));
     await capture('gallery-'+theme.id);
   }
   // Use the exact page templates to check existing CSS sizing and list alignment.
   for(const themeId of ['mint','grow-together','peach-soda']){
     const theme=APP_THEMES.find(t=>t.id===themeId);
     page=await open('pages/circles/index',theme);
     const groups=fixtures.groups.map((g,i)=>({...g,coverUrl:i===0?'/assets/icons/group.svg':i===1?'/assets/peach-soda/reader.png':'/assets/placeholder-test-missing.png',isPlaceholder:i===0,ownerAvatarUrl:''}));
     await page.setData({items:groups,previewItems:groups,recommendItems:groups});
     await app.evaluate(()=>{const p=getCurrentPages().at(-1);p.getTabBar?.()?.refreshTheme?.();const w=wx.getWindowInfo(),m=wx.getMenuButtonBoundingClientRect(),s=Number(w.statusBarHeight||20),h=m.height+Math.max(0,m.top-s)*2,z=Math.max(28,Math.min(m.height,36));p.setData({statusBarHeight:s,navBarHeight:h,navHeight:s+h,searchSize:z,searchTop:m.top-s+(m.height-z)/2,searchRight:Math.max(12,w.windowWidth-m.left+10)});return true;});
     await capture('circles-'+themeId);
     page=await open('pages/profile/index',theme);await page.setData({avatarUrl:''});
     await app.evaluate(()=>{getCurrentPages().at(-1).getTabBar?.()?.refreshTheme?.();return true});
     await capture('profile-'+themeId);
   }
   for(const route of ['pages/group-create/index','feature-pages/activity-create/index','feature-pages/activity-detail/index','pages/group-members/index']){
     const theme=APP_THEMES.find(t=>t.id==='peach-soda');page=await open(route,theme);
     if(route.includes('activity-detail'))await page.setData({hasCover:false,coverUrl:'/assets/icons/group.svg'});
     if(route.includes('group-members')){const d=await page.data();await page.setData({items:d.items.map(i=>({...i,avatarSrc:''}))});}
     await capture(route.split('/').at(-2)+'-peach-soda');
   }
   report.finished=true;save();
 }finally{save();await app.disconnect()}
}
main().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1)});
