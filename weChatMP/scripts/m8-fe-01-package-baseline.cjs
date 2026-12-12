/**
 * M8-FE-01：主包体积/页面基线（不切包，只度量）。
 * 用法：node scripts/m8-fe-01-package-baseline.cjs
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const appJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'));

function walk(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const name of fs.readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git' || name === '.test-build' || name === 'miniprogram_npm') {
      continue;
    }
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) walk(full, acc);
    else acc.push({ file: full, size: st.size });
  }
  return acc;
}

function mb(n) {
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

const pages = appJson.pages || [];
const hasSub = Boolean(appJson.subpackages || appJson.subPackages);
const files = walk(ROOT);
const total = files.reduce((s, f) => s + f.size, 0);
const byExt = {};
for (const f of files) {
  const ext = path.extname(f.file) || '(none)';
  byExt[ext] = (byExt[ext] || 0) + f.size;
}
const top = [...files].sort((a, b) => b.size - a.size).slice(0, 15);

const report = {
  generatedAt: new Date().toISOString(),
  mainPackagePages: pages.length,
  subpackagesConfigured: hasSub,
  lazyCodeLoading: appJson.lazyCodeLoading || null,
  workspaceFileBytes: total,
  workspaceFileMb: mb(total),
  topExtensions: Object.entries(byExt)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([ext, size]) => ({ ext, size, mb: mb(size) })),
  topFiles: top.map((f) => ({
    file: path.relative(ROOT, f.file).replace(/\\/g, '/'),
    size: f.size,
    mb: mb(f.size),
  })),
  note: '微信主包上限以开发者工具「代码质量」为准；本脚本含 docs/tests，仅作仓库基线，非上传包精确值。',
};

const outDir = path.join(ROOT, 'docs');
const outFile = path.join(outDir, 'm8-fe-01-package-baseline-latest.json');
fs.writeFileSync(outFile, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
console.log(`\nWrote ${path.relative(ROOT, outFile)}`);
