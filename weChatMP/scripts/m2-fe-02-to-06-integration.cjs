/**
 * 顺序执行 M2-FE-02～06 本机接口联调。
 * 用法：node scripts/m2-fe-02-to-06-integration.cjs
 */
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const scripts = [
  'm2-fe-02-integration.cjs',
  'm2-fe-03-integration.cjs',
  'm2-fe-04-integration.cjs',
  'm2-fe-05-integration.cjs',
  'm2-fe-06-integration.cjs',
];

async function waitReady() {
  const base = process.env.EASYHE_API || 'http://127.0.0.1:3000/api/v1';
  for (let i = 0; i < 30; i += 1) {
    try {
      const res = await fetch(`${base}/health/live`);
      if (res.ok) return;
    } catch {
      // backend may be restarting under --watch
    }
    await new Promise((r) => setTimeout(r, 400));
  }
}

async function main() {
  let failed = 0;
  for (const name of scripts) {
    await waitReady();
    const file = path.join(__dirname, name);
    console.log(`\n########## RUN ${name} ##########`);
    const result = spawnSync(process.execPath, [file], {
      stdio: 'inherit',
      env: process.env,
    });
    if (result.status !== 0) {
      failed += 1;
      console.error(`########## FAIL ${name} exit=${result.status} ##########`);
    } else {
      console.log(`########## OK ${name} ##########`);
    }
  }

  console.log(`\nSuite done: ${scripts.length - failed}/${scripts.length} scripts passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});


