const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),cp=require('node:child_process'),crypto=require('node:crypto'),readline=require('node:readline'),assert=require('node:assert/strict');
const automator=require('miniprogram-automator');
require('miniprogram-automator/out/MiniProgram').default.prototype.checkVersion=async function(){};
const root=path.resolve(__dirname,'..'), runId=Date.now().toString(36), harness=process.env.NATIVE_TOUR_HARNESS||path.join(root,'tmp','visitor-tour-native-'+runId), out=path.join(root,'docs','archive','design','visitor-tour','native-uat-'+runId);
const cli='D:/Software/微信web开发者工具/cli.bat', port=9471, key='easyhe_visitor_tour_v1';
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const report={runId,renderer:'WeChat DevTools native WXML/WXSS',data:'Isolated project with local HTTP public-circle fixtures; production API is not contacted',checkpoints:[],clicks:[],requests:[],exceptions:[]};
let app, fixtureMode='normal';
function log(...v){console.log(new Date().toISOString(),...v)}
function save(){fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));}
const group={id:'visitor-circle',name:'一起读书，一起成长',description:'每天读一点，记录收获，遇见一起坚持的伙伴。',visibility:'DISCOVERABLE',joinPolicy:'APPROVAL',status:'ACTIVE',memberCount:12,tags:['阅读','成长'],ownerNickname:'阅读伙伴'};
const server=http.createServer((req,res)=>{
 const url=new URL(req.url,'http://localhost');report.requests.push({method:req.method,path:url.pathname,authorization:!!req.headers.authorization});
 let data={items:[],total:0,page:1,pageSize:20,businessDate:'2026-12-26',ruleVersions:[],metricVersion:1};
 if(url.pathname==='/api/v1/groups/discover')data={...data,items:fixtureMode==='empty'?[]:[group],total:fixtureMode==='empty'?0:1};
 else if(url.pathname==='/api/v1/groups/discover/visitor-circle')data=group;
 else if(!url.pathname.startsWith('/api/v1/groups/discover/')){res.writeHead(403,{'content-type':'application/json'});res.end(JSON.stringify({code:'FORBIDDEN',message:'Only public browsing is permitted by this test fixture'}));return;}
 res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({code:'OK',data}));
});
function runCli(args){return new Promise((resolve,reject)=>{
 const command="& '"+cli.replaceAll("'","''")+"' "+args.map(s=>"'"+s.replaceAll("'","''")+"'").join(' ');
 const child=cp.spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true});
 let output='';child.stdout.on('data',d=>{output+=d;process.stdout.write(d)});child.stderr.on('data',d=>{output+=d;process.stdout.write(d)});
 const timer=setTimeout(()=>{child.kill();reject(new Error('CLI timeout: '+output.slice(-1000)))},150000);
 child.on('error',e=>{clearTimeout(timer);reject(e)});child.on('exit',code=>{clearTimeout(timer);code===0?resolve():reject(new Error('CLI exit '+code+': '+output.slice(-1000)))});
});}
async function compileNative(){
 await new Promise((resolve,reject)=>{
  cp.execFile('python',[path.join(__dirname,'lib/visitor-tour-desktop.py'),JSON.parse(fs.readFileSync(path.join(harness,'project.config.json'),'utf8')).projectname],{windowsHide:true},(e,stdout,stderr)=>{if(stdout)process.stdout.write(stdout);e?reject(new Error(stderr||e.message)):resolve()});
 });
 await wait(8000);
}
async function launch(){
 if(!process.argv.includes('--attach')){await runCli(['open','--project',harness,'--trust-project']);await runCli(['auto','--project',harness,'--auto-port',String(port),'--trust-project']);}
 await compileNative();app=await automator.connect({wsEndpoint:'ws://127.0.0.1:'+port});
 app.on('exception',e=>{report.exceptions.push(String(e.message||e));save()});
 log('Connected native project',harness);
}
async function state(){const json=await app.evaluate(()=>{
 const pages=getCurrentPages(),p=pages[pages.length-1],c=p?.selectComponent('#visitorTour');
 const a=getApp();if(!a?.globalData)return JSON.stringify({starting:true});if(!a.globalData.__nativeTourBoot)a.globalData.__nativeTourBoot=Date.now()+'-'+Math.random();
 return JSON.stringify({path:p?.route,boot:a.globalData.__nativeTourBoot,storage:wx.getStorageSync('easyhe_visitor_tour_v1'),auth:p?.data.isAuthenticated,loading:p?.data.loading,error:p?.data.error,items:p?.data.items?.length,canView:p?.data.canView,canViewLeaderboard:p?.data.canViewLeaderboard,theme:p?.data.appThemeId,tour:c?{visible:c.data.visible,step:c.data.step,busy:c.data.busy,fallback:c.data.fallbackMode,layout:c.data.layout}:null});
 });return JSON.parse(json);}
async function ready(oldBoot){
 let last;
 for(let i=0;i<80;i++){
  try{last=await state();if(last.path&&last.boot&&(!oldBoot||last.boot!==oldBoot))return last}catch(e){last={starting:true,message:e.message}}
  await wait(350);
 }
 throw new Error('Native app did not finish startup: '+JSON.stringify(last));
}
async function checkpoint(name,predicate){
 let s;
 for(let i=0;i<35;i++){s=await state();if(predicate(s)){await wait(300);await app.screenshot({path:path.join(out,name+'.png')});report.checkpoints.push({name,...s});save();log('PASS',name,s.path,JSON.stringify(s.storage));return s}await wait(250)}
 throw new Error(name+' did not satisfy its condition: '+JSON.stringify(s));
}
async function tap(selector){
 const before=await state();let point;
 if(selector==='.tour-target'){
  const r=before.tour.layout;point={x:r.left+r.width/2,y:r.top+r.height/2};
 }else{
  await app.evaluate(selector=>{
   const page=getCurrentPages().slice(-1)[0];const c=page.selectComponent('#visitorTour') || page;
   getApp().globalData.__nativeTouchRect=null;
   c.createSelectorQuery().select(selector).boundingClientRect(r=>{getApp().globalData.__nativeTouchRect=r}).exec();
   return true;
  },selector);
  await wait(300);
  const r=JSON.parse(await app.evaluate(()=>JSON.stringify(getApp().globalData.__nativeTouchRect)));
  assert.ok(r,'rendered control must have a measured rectangle');point={x:r.left+r.width/2,y:r.top+r.height/2};
 }
 const info=JSON.parse(await app.evaluate(()=>JSON.stringify(wx.getWindowInfo())));
 const custom=JSON.parse(fs.readFileSync(path.join(root,before.path+'.json'),'utf8')).navigationStyle==='custom';
 const screenPoint={x:point.x,y:point.y+(custom?0:info.statusBarHeight+44)};
 const shot=path.join(out,'click-reference.png');await app.screenshot({path:shot});
 log('Dispatching native simulator mouse click',selector,JSON.stringify(screenPoint));
 const physical=await new Promise((resolve,reject)=>{
  const title=JSON.parse(fs.readFileSync(path.join(harness,'project.config.json'),'utf8')).projectname;
  cp.execFile('python',[path.join(__dirname,'lib/visitor-tour-desktop.py'),title,'tap',shot,String(screenPoint.x),String(screenPoint.y),String(info.screenWidth)],{windowsHide:true},(e,stdout,stderr)=>e?reject(new Error(stderr||e.message)):resolve(JSON.parse(stdout)));
 });
 await wait(700);let after;for(let i=0;i<35;i++){after=await state();if(selector==='.tour-skip'?after.storage?.status==='DISMISSED':after.path&&after.path!==before.path)break;await wait(300)}
 report.clicks.push({...physical,selector,point,screenPoint,windowInfo:info,before:before.path,after:after.path});save();log('Native mouse result',after.path,JSON.stringify(after.storage));return after;
}
async function coldRestart(){
 const old=await ready();await compileNative();const fresh=await ready(old.boot);
 assert.notEqual(fresh.boot,old.boot,'cold restart must create a new JS app instance');
 report.checkpoints.push({name:'cold-restart',oldBoot:old.boot,newBoot:fresh.boot});save();return fresh;
}
async function command(cmd){
 if(cmd.op==='state'){log('STATE',JSON.stringify(await ready()));return}
 if(cmd.op==='protocol'){const p=await app.CDP().listProtocol();fs.writeFileSync(path.join(out,'cdp-protocol.json'),JSON.stringify(p,null,2));log('CDP protocol saved');return}
 if(cmd.op==='tap'){await tap(cmd.selector||'.tour-target');return}
 if(cmd.op==='shot'){await checkpoint(cmd.name||'debug',()=>true);return}
 if(cmd.op==='restart'){await coldRestart();log('STATE',JSON.stringify(await ready()));return}
 if(cmd.op==='fresh'){await app.callWxMethod('removeStorageSync',key);await coldRestart();return}
 if(cmd.op==='finish'){
  await checkpoint('01-search-entry',s=>s.path==='pages/circles/index'&&s.tour?.visible&&s.tour.step===0&&!s.tour.fallback);
  await tap('.tour-target');await checkpoint('02-circle-card',s=>s.path==='pages/group-search/index'&&s.tour?.visible&&s.tour.step===1&&!s.tour.fallback);
  await tap('.tour-target');await checkpoint('03-public-ranking-entry',s=>s.path==='pages/group-detail/index'&&s.tour?.visible&&s.tour.step===2&&!s.tour.fallback);
  await tap('.tour-target');await checkpoint('04-ranking',s=>s.path==='pages/completion-leaderboard/index'&&s.storage.status==='ACTIVE'&&!s.loading&&!s.error&&s.canView);
  await tap('.tour-continue');
  await checkpoint('04-practice',s=>s.path==='pages/onboarding-guide/index');
  for(let i=0;i<5;i++){await tap('.guide-primary');await wait(500);}
  await checkpoint('04-completed-ranking',s=>s.path==='pages/completion-leaderboard/index'&&s.storage.status==='COMPLETED');
  await app.switchTab('/pages/circles/index');await checkpoint('05-completed-return',s=>s.path==='pages/circles/index'&&s.storage.status==='COMPLETED'&&!s.tour?.visible);
  await app.switchTab('/pages/profile/index');await app.switchTab('/pages/circles/index');await checkpoint('06-completed-reenter',s=>s.storage.status==='COMPLETED'&&!s.tour?.visible);
  await coldRestart();await checkpoint('07-completed-cold-start',s=>s.storage.status==='COMPLETED'&&!s.tour?.visible);return;
 }
 if(cmd.op==='skip'){
  await app.callWxMethod('removeStorageSync',key);await coldRestart();
  await checkpoint('08-skip-new-start',s=>s.tour?.visible&&s.tour.step===0);
  await tap('.tour-target');await checkpoint('09-before-skip',s=>s.tour?.visible&&s.tour.step===1&&!s.tour.fallback);
  await tap('.tour-skip');await checkpoint('10-skipped',s=>s.storage.status==='DISMISSED'&&!s.tour?.visible);
  await app.switchTab('/pages/circles/index');await checkpoint('11-skipped-return',s=>s.storage.status==='DISMISSED'&&!s.tour?.visible);
  await app.switchTab('/pages/profile/index');await app.switchTab('/pages/circles/index');await checkpoint('12-skipped-reenter',s=>s.storage.status==='DISMISSED'&&!s.tour?.visible);
  await coldRestart();await checkpoint('13-skipped-cold-start',s=>s.storage.status==='DISMISSED'&&!s.tour?.visible);return;
 }
 if(cmd.op==='done'){
  assert.deepEqual(report.exceptions,[]);assert.ok(report.requests.every(r=>r.path.startsWith('/api/v1/groups/discover')&&!r.authorization),'all requests must be anonymous public browsing');
  report.status='PASSED';save();log('ALL NATIVE CHECKS PASSED',out);await app.disconnect();app=null;server.close();process.exit(0);
 }
 throw new Error('Unknown command '+cmd.op);
}
async function main(){
 fs.mkdirSync(harness,{recursive:true});fs.mkdirSync(out,{recursive:true});
 if(!process.env.NATIVE_TOUR_HARNESS)for(const name of ['assets','components','config','constants','custom-tab-bar','feature-pages','pages','services','stores','styles','typings','utils'])fs.cpSync(path.join(root,name),path.join(harness,name),{recursive:true});
 if(!process.env.NATIVE_TOUR_HARNESS)for(const name of ['app.ts','app.json','app.wxss','sitemap.json','tsconfig.json'])if(fs.existsSync(path.join(root,name)))fs.copyFileSync(path.join(root,name),path.join(harness,name));
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const fixturePort=server.address().port;const fixtureBase='http://127.0.0.1:'+fixturePort+'/api/v1';
 let env=fs.readFileSync(path.join(harness,'config/env.ts'),'utf8');
 env=env.replace(/export const SERVER_API_BASE = .*;/,'export const SERVER_API_BASE = '+JSON.stringify(fixtureBase)+';');fs.writeFileSync(path.join(harness,'config/env.ts'),env);
 // DevTools is envVersion=develop and prefers local-api.override over SERVER_API_BASE.
 fs.writeFileSync(path.join(harness,'config/local-api.override.ts'),'export const localApiOverride: string | null = '+JSON.stringify(fixtureBase)+';\n');
 const config=JSON.parse(fs.readFileSync(path.join(root,'project.config.json'),'utf8'));config.projectname=process.env.NATIVE_TOUR_HARNESS?JSON.parse(fs.readFileSync(path.join(harness,'project.config.json'),'utf8')).projectname:'访客引导原生验收-'+runId;config.setting.urlCheck=false;config.setting.compileHotReLoad=false;config.condition={miniprogram:{list:[]}};
 fs.writeFileSync(path.join(harness,'project.config.json'),JSON.stringify(config,null,2));
 const files=['utils/onboarding.ts','components/visitor-tour/index.ts','components/visitor-tour/index.wxml','components/visitor-tour/index.wxss',...['circles','group-search','group-detail','completion-leaderboard'].flatMap(p=>['ts','wxml','json'].map(ext=>'pages/'+p+'/index.'+ext))];
 report.sourceHashes=Object.fromEntries(files.map(file=>{const src=fs.readFileSync(path.join(root,file)),copy=fs.readFileSync(path.join(harness,file));assert.deepEqual(copy,src);return[file,crypto.createHash('sha256').update(src).digest('hex')]}));
 report.harness=harness;report.fixturePort=fixturePort;save();log('Prepared isolated byte-identical business pages',harness);
 await launch();
 try{log('STATE',JSON.stringify(await ready()))}catch(e){if(!process.argv.includes('--interactive'))throw e;log('Initial read unavailable:',e.message)}
 if(process.argv.includes('--interactive')){
  const lines=readline.createInterface({input:process.stdin});let pending=Promise.resolve();lines.on('line',line=>{pending=pending.then(async()=>{try{await command(JSON.parse(line));log('COMMAND DONE')}catch(e){report.lastError=String(e.stack||e);save();console.error('COMMAND FAILED',e.stack)}})});log('READY: JSON commands finish / skip / state / tap / restart / done');
 }else{const initial=await ready();if(initial.storage?.status!=='ACTIVE'||initial.storage?.step!==0)await command({op:'fresh'});await command({op:'finish'});await command({op:'skip'});await command({op:'done'})}
}
main().catch(async e=>{report.status='FAILED';report.lastError=String(e.stack||e);save();console.error(e);try{await app?.disconnect()}catch{}server.close();process.exitCode=1});
