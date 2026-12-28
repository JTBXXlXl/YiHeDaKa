/* Compare against the source snapshot taken before this visual acceptance task. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const baseline = JSON.parse(fs.readFileSync(path.join(root, 'tmp/peach-acceptance-before.json'), 'utf8'));
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const changed = Object.keys(baseline).filter(file => !fs.existsSync(path.join(root, file)) || hash(fs.readFileSync(path.join(root, file))) !== baseline[file]);
const allowed = new Set(['styles/peach-soda-v3.wxss', 'custom-tab-bar/index.wxml', 'custom-tab-bar/index.wxss',
  'pages/login/index.wxml', 'pages/themes/index.wxml',
  'assets/tab/group-peach-soda-selected.png', 'assets/tab/user-peach-soda-selected.png']);
const unexpected = changed.filter(file => !allowed.has(file));
assert.deepEqual(unexpected, [], 'only approved peach presentation files may change');
const business = Object.keys(baseline).filter(file => file.endsWith('.ts'));
assert.ok(business.every(file => hash(fs.readFileSync(path.join(root, file))) === baseline[file]), 'all application TS is unchanged');
const config = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
const routes = [...config.pages, ...config.subPackages.flatMap(p => p.pages.map(r => p.root + '/' + r))];
for (const route of routes) {
  const file = route + '.wxml';
  let source = fs.readFileSync(path.join(root, file), 'utf8');
  if (route === 'pages/login/index') source = source.replace(
    `src="{{appThemeId === 'peach-soda' ? '/assets/peach-soda/reader.png' : '/assets/brand-logo.png'}}"`, `src="/assets/brand-logo.png"`);
  if (route === 'pages/themes/index') source = source.replace(
    `mode="{{preview.id === 'peach-soda' ? 'aspectFit' : 'widthFix'}}"`, `mode="widthFix"`);
  assert.equal(hash(source), baseline[file], route + ' business bindings must be byte-identical after presentation attributes are normalized');
  for (const ext of ['wxml', 'wxss', 'json']) {
    assert.equal(hash(fs.readFileSync(path.join(root, route + '.' + ext))),
      hash(fs.readFileSync(path.join(root, 'tmp/peach-visual-harness', route + '.' + ext))), 'harness must render the final source: ' + route + '.' + ext);
  }
}
const otherThemes = Object.keys(baseline).filter(file =>
  file.startsWith('assets/cartoon/') ||
  file.startsWith('assets/theme-icons/') && !file.includes('/peach-soda/') ||
  file.startsWith('assets/tab/') && !file.includes('peach-soda') ||
  file.startsWith('styles/') && !file.includes('peach-soda'));
assert.ok(otherThemes.every(file => hash(fs.readFileSync(path.join(root, file))) === baseline[file]));
const report = { registeredPages: routes.length, unchangedBusinessTemplates: routes.length,
  unchangedApplicationTypeScriptFiles: business.length, unchangedOtherThemeFiles: otherThemes.length,
  changedExistingPresentationFiles: changed, unexpectedChanges: unexpected, finalHarnessMatchesSource: true };
fs.writeFileSync(path.join(root, 'docs/archive/design/theme-review-peach-soda/acceptance/isolation.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
