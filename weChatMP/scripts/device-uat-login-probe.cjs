const fs = require('fs');
const path = require('path');
const automator = require('miniprogram-automator');
const MiniProgram = require('miniprogram-automator/out/MiniProgram').default;

MiniProgram.prototype.checkVersion = async function checkVersionPatched() {};

const OUT = path.join(__dirname, '..', 'docs', 'device-uat-20261118', 'login-probe.json');

async function main() {
  const miniProgram = await automator.connect({ wsEndpoint: 'ws://127.0.0.1:9420' });
  const report = { startedAt: new Date().toISOString() };
  try {
    await miniProgram.reLaunch('/pages/login/index');
    await new Promise((r) => setTimeout(r, 800));

    const page = await miniProgram.currentPage();
    await page.setData({ agreed: true, loginDisabled: false });
    await new Promise((r) => setTimeout(r, 200));

    const btn = await page.$('#login-action');
    report.hasLoginButton = Boolean(btn);
    if (btn) {
      try {
        await btn.tap();
        report.loginTap = 'ok';
      } catch (error) {
        report.loginTap = error && error.message ? error.message : String(error);
      }
    }
    await new Promise((r) => setTimeout(r, 2500));
    report.afterLoginPath = (await miniProgram.currentPage()).path;

    await miniProgram.reLaunch('/pages/login/index');
    await new Promise((r) => setTimeout(r, 800));
    const guestPage = await miniProgram.currentPage();
    const guest = await guestPage.$('.guest-action');
    report.hasGuestButton = Boolean(guest);
    if (guest) {
      await guest.tap();
      report.guestTap = 'ok';
    }
    await new Promise((r) => setTimeout(r, 1500));
    report.afterGuestPath = (await miniProgram.currentPage()).path;
  } finally {
    await miniProgram.disconnect();
  }
  report.finishedAt = new Date().toISOString();
  fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
