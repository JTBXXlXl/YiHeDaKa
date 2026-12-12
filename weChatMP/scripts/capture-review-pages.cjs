const fs = require('fs');
const path = require('path');
const automator = require('miniprogram-automator');
const MiniProgram = require('miniprogram-automator/out/MiniProgram').default;
MiniProgram.prototype.checkVersion = async function () {};
const root = path.resolve(__dirname, '..');
const out = path.join(root, 'docs', 'user-manual-images', 'review-core');
fs.mkdirSync(out, { recursive: true });
const pages = [
  ['圈子成员', '/pages/group-members/index?groupId=demo'],
  ['评论与点评', '/pages/checkin-detail/index?checkinId=demo'],
  ['创建计划', '/pages/plan-create/index?groupId=demo'],
  ['创建计划任务', '/pages/activity-create/index?groupId=demo&planId=demo'],
  ['创建独立任务', '/pages/activity-create/index?groupId=demo'],
  ['打卡提交', '/pages/checkin-submit/index?activityId=demo'],
];
(async () => {
  const app = await automator.connect({wsEndpoint:'ws://127.0.0.1:9448'});
  for (const [name, url] of pages) {
    try {
      const page = await app.reLaunch(url);
      await page.waitFor(1200);
      const file = path.join(out, `${name}.png`);
      await app.screenshot({path:file});
      console.log(name, page.path, file);
    } catch (e) { console.error(name, e.message); }
  }
  await app.close();
})().catch(e=>{console.error(e);process.exit(1)});
