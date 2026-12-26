// Compile into a brand-new temporary directory; removed pages must never run from stale output.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'easyhe-p105-'));
const build = path.join(directory, 'build');
const preload = path.join(directory, 'preload.cjs');
fs.writeFileSync(preload, `
const Module=require('node:module'); const path=require('node:path');
const original=Module._resolveFilename;
Module._resolveFilename=function(request,...args){
  if(typeof request==='string'){
    const normalized=request.replaceAll('\\\\','/');
    const marker='.test-build/';const at=normalized.indexOf(marker);
    if(at>=0)request=path.join(process.env.EASYHE_P105_TEST_BUILD,normalized.slice(at+marker.length));
  }
  return original.call(this,request,...args);
};
`);
const compile = spawnSync(process.execPath, [path.join(root, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.test.json', '--outDir', build], {
  cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
});
if (compile.status !== 0) {
  console.error(compile.stdout, compile.stderr);
  process.exitCode = compile.status || 1;
} else {
  const files = process.argv.includes('--all')
    ? fs.readdirSync(path.join(root, 'tests')).filter(name => name.endsWith('.spec.cjs')).map(name => `tests/${name}`)
    : ['page-request-lifecycle', 'post-success-isolation', 'unknown-result-retry', 'account-cache-isolation', 'session-isolation', 'summary', 'completion-statistics', 'platform-m7'].map(name => `tests/${name}.spec.cjs`);
  const result = spawnSync(process.execPath, ['--test', '--test-reporter=tap', '--test-concurrency=4', ...files], {
    cwd: root, encoding: 'utf8', maxBuffer: 30 * 1024 * 1024,
    env: { ...process.env, EASYHE_P105_TEST_BUILD: build, NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --require="${preload.replaceAll('\\', '/')}"` },
  });
  console.log(result.stdout.split('\n').filter(line => /^\s*not ok|^# (tests|suites|pass|fail|cancelled|skipped|duration)/.test(line)).join('\n'));
  if (result.stderr) console.error(result.stderr);
  if (result.error) console.error(result.error.message);
  process.exitCode = result.status || (result.error ? 1 : 0);
}
console.log(`Fresh test build: ${directory}`);
