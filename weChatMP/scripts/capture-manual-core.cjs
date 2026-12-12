const fs = require('fs');
const path = require('path');
const automator = require('miniprogram-automator');
const MiniProgram = require('miniprogram-automator/out/MiniProgram').default;
MiniProgram.prototype.checkVersion = async function () {};
const root = path.resolve(__dirname, '..');
const out = path.join(root, 'docs', 'user-manual-images', 'core');
fs.mkdirSync(out, { recursive: true });
const pages = [
  ['圈子成员','/pages/group-members/index'],
  ['创建计划','/pages/plan-create/index'],
  ['创建计划任务','/pages/activity-create/index?planId=demo'],
  ['创建独立任务','/pages/activity-create/index'],
  ['打卡提交','/pages/checkin-submit/index'],
  ['评论与点评','/pages/checkin-detail/index'],
];
(async()=>{
 const app=await automator.connect({wsEndpoint:'ws://127.0.0.1:9448'});
 try {for(const [name,url] of pages){try{const page=await app.reLaunch(url);await page.waitFor(1300);const file=path.join(out,name+'.png');await app.screenshot({path:file});console.log(name,file)}catch(e){console.error(name,e.message)}}}finally{await app.close()}
})().catch(e=>{console.error(e);process.exit(1)});
