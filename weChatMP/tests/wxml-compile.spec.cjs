const { it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const compiler = process.env.WECHAT_WCC_PATH || 'D:\\Software\\微信web开发者工具\\resources\\app.asar.unpacked\\node_modules\\wcc-exec\\wcc.exe';
function templates(dir) {
 return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const file = path.join(dir, entry.name);
  return entry.isDirectory() ? templates(file) : file.endsWith('.wxml') ? [file] : [];
 });
}
it('all page and component templates compile with the native WeChat WXML compiler', { skip: !fs.existsSync(compiler) && 'Set WECHAT_WCC_PATH to the native WXML compiler' }, () => {
 const failures = ['pages','feature-pages','components'].flatMap(templates).flatMap(file => {
  const result = spawnSync(compiler, [file], { encoding: 'utf8' });
  return result.status === 0 ? [] : [`${file}: ${result.stderr || result.error || result.status}`];
 });
 assert.deepEqual(failures, []);
});
