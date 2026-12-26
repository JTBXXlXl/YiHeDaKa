/* Native visual checks in an isolated renderer; never perform actual authentication. */
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const auto=require('miniprogram-automator');
require('miniprogram-automator/out/MiniProgram').default.prototype.checkVersion=async()=>{};
const {APP_THEMES}=require('../.test-build/constants/themes.js');
const {themeData}=require('../.test-build/utils/theme.js');
const out=path.resolve(__dirname,'../docs/login-redesign/native');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function main(){
 fs.mkdirSync(out,{recursive:true});const app=await auto.connect({wsEndpoint:'ws://127.0.0.1:9453'});
 const report=process.argv.includes('--resume') && fs.existsSync(path.join(out,'report.json'))
  ? JSON.parse(fs.readFileSync(path.join(out,'report.json'),'utf8'))
  : {renderer:'WeChat native WXML/WXSS',scope:'Exact source presentation with inert login handlers; no backend authentication',screenshots:[],exceptions:[],finished:false};
 report.finished=false;
 const save=()=>fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));
 app.on('exception',e=>report.exceptions.push(String(e.message||e)));
 async function capture(theme,state){
  if(report.screenshots.some(s=>s.theme===theme.id&&s.state===state))return;
  console.log('Checking '+theme.id+' '+state);
  await wait(120);
  let metrics;
  if(process.argv.includes('--geometry')) {
   metrics=JSON.parse(await app.evaluate(()=>new Promise(resolve=>{
   const q=wx.createSelectorQuery();
   q.select('.login-page').boundingClientRect();q.select('.login-actions').boundingClientRect();q.select('.login-legal').boundingClientRect();
   q.select('.login-cancel').boundingClientRect();
   q.select('.login-action').boundingClientRect();q.select('.login-art').boundingClientRect();
   q.exec(rows=>resolve(JSON.stringify({page:rows[0],actions:rows[1],legal:rows[2],guest:rows[3],login:rows[4],art:rows[5],window:wx.getWindowInfo()})));
  })));
  const w=metrics.window.windowWidth;
  for(const key of ['actions','legal','guest','login'])assert.ok(metrics[key].left>=-.75&&metrics[key].right<=w+.75,theme.id+' '+state+' '+key+' horizontal bounds');
  assert.ok(metrics.login.height>=44&&metrics.guest.height>=44,'touch targets');
  assert.ok(metrics.legal.bottom<=metrics.page.bottom+1,'legal links are in normal page flow');
  } else {
   // SelectorQuery promises intermittently stall in this DevTools version.
   // A screenshot-only recapture keeps completed layout checks independent of that RPC.
   metrics=JSON.parse(await app.evaluate(()=>{const p=getCurrentPages()[getCurrentPages().length-1];return JSON.stringify({window:wx.getWindowInfo(),theme:p.data.appThemeId,agreed:p.data.agreed,isSubmitting:p.data.isSubmitting})}));
   assert.equal(metrics.theme,theme.id);
  }
  const name=theme.id+'-'+state+'.png';await app.screenshot({path:path.join(out,name)});
  report.screenshots.push({theme:theme.id,state,screenshot:name,metrics});save();console.log(theme.id+' '+state+': captured');
 }
 try{
  let page=await app.currentPage();
  console.log('Renderer route: '+page.path);
  if(page.path!=='pages/login/index')page=await app.navigateTo('/pages/login/index');
  assert.equal(page.path,'pages/login/index');
  for(const theme of APP_THEMES){
   await app.evaluate(id=>{wx.setStorageSync('easyhe_appearance_theme',id);return true},theme.id);
   page=await app.redirectTo('/pages/login/index');
   await page.setData({...themeData(theme),agreed:true,loginDisabled:false,isSubmitting:false,errorText:'',loginPressed:false});
   await capture(theme,'ready');
   await page.setData({agreed:false,loginDisabled:true});await capture(theme,'unchecked');
  }
  for(const id of ['lavender','grow-together','peach-soda']){
   const theme=APP_THEMES.find(t=>t.id===id);
   await app.evaluate(id=>{wx.setStorageSync('easyhe_appearance_theme',id);return true},theme.id);
   page=await app.redirectTo('/pages/login/index');
   await page.setData({...themeData(theme),agreed:true,loginDisabled:true,isSubmitting:true,errorText:''});await capture(theme,'submitting');
   await page.setData({loginDisabled:false,isSubmitting:false,errorText:'无法连接服务器，请检查网络后重试'});await capture(theme,'error');
  }
  assert.deepEqual(report.exceptions,[]);assert.equal(report.screenshots.length,34);report.finished=true;save();
 }finally{save();await app.disconnect()}
}
main().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1)});
