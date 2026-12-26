const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const compiler = process.env.WECHAT_WCSC_PATH || 'D:/Software/微信web开发者工具/resources/app.asar.unpacked/node_modules/wcc-exec/wcsc.exe';
function styles(dir) {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(entry => {
    const name = dir + '/' + entry.name;
    return entry.isDirectory() ? styles(name) : name.endsWith('.wxss') ? [name] : [];
  });
}
test('all WXSS files and imported dependencies compile with the native WeChat stylesheet compiler', {
  skip: !fs.existsSync(compiler) && 'Set WECHAT_WCSC_PATH to the native WeChat stylesheet compiler',
}, () => {
  const files = ['app.wxss', ...['styles', 'pages', 'feature-pages', 'components', 'custom-tab-bar'].flatMap(styles)];
  const output = path.join(os.tmpdir(), 'easyhe-native-wxss-' + process.pid + '.js');
  try {
    const result = spawnSync(compiler, ['-o', output, ...files], { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr || result.error?.message || result.stdout);
  } finally {
    if (fs.existsSync(output)) fs.unlinkSync(output);
  }
});
