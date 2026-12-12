/**
 * One-shot: ensure legacy integrate scripts send M13-required checkin title.
 * Skips intentional negative cases that already assert title validation.
 */
const fs = require('fs');
const path = require('path');

const roots = [
  path.join(__dirname, '../../wechat-miniprogram/scripts'),
  path.join(__dirname),
];

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (name.endsWith('.cjs') && !name.startsWith('_patch-')) out.push(p);
  }
  return out;
}

const files = roots.flatMap((r) => walk(r));
let changed = 0;
for (const file of files) {
  let s = fs.readFileSync(file, 'utf8');
  const orig = s;
  s = s.replace(
    /body:\s*\{\s*activityId:\s*([^,\n]+),\s*text:/g,
    "body: { activityId: $1, title: '联调打卡', text:",
  );
  s = s.replace(
    /body:\s*\{\s*activityId,\s*text:/g,
    "body: { activityId, title: '联调打卡', text:",
  );
  s = s.replace(
    /body:\s*\{\s*\n(\s*)activityId:\s*([^,\n]+),\s*\n(\s*)text:/g,
    "body: {\n$1activityId: $2,\n$1title: '联调打卡',\n$3text:",
  );
  s = s.replace(
    /body:\s*\{\s*\n(\s*)activityId,\s*\n(\s*)text:/g,
    "body: {\n$1activityId,\n$1title: '联调打卡',\n$2text:",
  );
  s = s.replace(
    /const body = \{ activityId: checkinActivityId, text:/g,
    "const body = { activityId: checkinActivityId, title: '联调打卡', text:",
  );
  s = s.replace(
    /body:\s*\{\s*text:\s*'M4QA补交正文'\s*\}/g,
    "body: { title: '联调打卡', text: 'M4QA补交正文' }",
  );
  s = s.replace(
    /body:\s*\{\s*text:\s*'M4QA编辑后'\s*\}/g,
    "body: { title: '联调打卡', text: 'M4QA编辑后' }",
  );
  if (s !== orig) {
    fs.writeFileSync(file, s);
    changed += 1;
    console.log('patched', path.relative(process.cwd(), file));
  }
}
console.log('files_changed', changed);
