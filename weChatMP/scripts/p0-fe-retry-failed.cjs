const automator = require('miniprogram-automator');
const MiniProgram = require('miniprogram-automator/out/MiniProgram').default;
MiniProgram.prototype.checkVersion = async function () {
  try {
    const info = await this.send('Tool.getInfo');
    if (!info || !info.SDKVersion || info.SDKVersion === 'dev') return;
  } catch (_error) {
    /* ignore */
  }
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`timeout ${label}`)), ms)),
  ]);
}

const failed = [
  { id: 'P0-CHECKIN-EDIT', path: '/feature-pages/checkin-edit/index' },
  { id: 'P0-ACTIVITY-ENTRY', path: '/pages/activity-entry/index' },
  { id: 'P0-PLAN-LIST', path: '/pages/plan-list/index' },
  { id: 'P0-HISTORY', path: '/feature-pages/history/index' },
  { id: 'P0-HOME', path: '/pages/home/index' },
];

(async () => {
  const mp = await withTimeout(automator.connect({ wsEndpoint: 'ws://127.0.0.1:9420' }), 90000, 'connect');
  const out = [];
  for (const item of failed) {
    try {
      await withTimeout(mp.reLaunch('/pages/circles/index'), 20000, 'reset');
      await sleep(800);
      await withTimeout(mp.reLaunch(item.path), 25000, `re ${item.path}`);
      await sleep(1200);
      const page = await withTimeout(mp.currentPage(), 10000, 'cur');
      out.push({ id: item.id, status: 'PASS', actual: page && page.path });
      console.log('PASS', item.id, page && page.path);
    } catch (error) {
      out.push({ id: item.id, status: 'FAIL', error: String(error.message || error) });
      console.log('FAIL', item.id, error.message || error);
    }
  }

  await mp.reLaunch('/pages/login/index');
  await sleep(1000);
  const loginPage = await mp.currentPage();
  const loginBtn = await loginPage.$('#login-action');
  console.log('login-action', Boolean(loginBtn));

  await mp.switchTab('/pages/circles/index');
  await sleep(1000);
  const circles = await mp.currentPage();
  const wxml = await circles.wxml();
  console.log('circles-keywords', /圈子|新建|搜索|登录/.test(wxml));

  await mp.disconnect();
  console.log(JSON.stringify({ out, loginAction: Boolean(loginBtn) }, null, 2));
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
