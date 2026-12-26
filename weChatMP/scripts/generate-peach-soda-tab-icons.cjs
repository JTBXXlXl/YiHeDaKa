/* Peach-only navigation assets: vector outlines and approved dimensional mascots. */
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const { createCanvas, loadImage } = require(require.resolve('@napi-rs/canvas', {
  paths: [root, path.resolve(root, '../backend')],
}));

const OUT = path.join(root, 'assets/tab');
const SIZE = 128;

function writeSvgPng(name, svg) {
  const base = path.join(OUT, name);
  fs.writeFileSync(`${base}.svg`, svg);
  return loadImage(Buffer.from(svg)).then((img) => {
    const canvas = createCanvas(SIZE, SIZE);
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.drawImage(img, 0, 0, SIZE, SIZE);
    fs.writeFileSync(`${base}.png`, canvas.toBuffer('image/png'));
  });
}


/** V3 approved reference: peach outline / filled peach, smile / peach mascot. */
function referenceIcon(kind) {
  const stroke = '#826972';
  const body = 'M64 36C49 22 20 32 18 59c-3 28 18 48 46 52 28-4 49-24 46-52-2-27-31-37-46-23Z';
  const defs = '<defs><radialGradient id="peach" cx="34%" cy="28%" r="78%"><stop stop-color="#FFE8EC"/><stop offset=".56" stop-color="#FFBDC9"/><stop offset="1" stop-color="#F595AD"/></radialGradient><linearGradient id="leaf" x2="1" y2="1"><stop stop-color="#BDD98D"/><stop offset="1" stop-color="#77B47A"/></linearGradient></defs>';
  const leaves = '<path d="M64 36c-2-10-1-15 4-21" stroke="#977454" stroke-width="4" stroke-linecap="round"/><path d="M64 29C49 8 30 12 25 16c5 14 24 22 39 13Z" fill="url(#leaf)" stroke="#88B97C" stroke-width="1.5"/><path d="m31 17 29 11" stroke="#87B87C" stroke-width="1.5" stroke-linecap="round"/>';
  let content;
  if (kind === 'smile') {
    content = `<circle cx="64" cy="64" r="45" stroke="${stroke}" stroke-width="6"/><circle cx="48" cy="57" r="4" fill="${stroke}"/><circle cx="80" cy="57" r="4" fill="${stroke}"/><path d="M44 75c10 13 30 13 40 0" stroke="${stroke}" stroke-width="5" stroke-linecap="round"/>`;
  } else if (kind === 'outline') {
    content = `<path d="${body}" stroke="${stroke}" stroke-width="6" stroke-linejoin="round"/><path d="M64 35c-9-17-25-19-32-17 6 13 18 17 32 17Zm0 0c-2-10-1-15 4-21" stroke="${stroke}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><path d="M64 40c-9 14-9 30-5 42" stroke="${stroke}" stroke-width="3" stroke-linecap="round"/>`;
  } else {
    content = `${defs}${leaves}<path d="${body}" fill="url(#peach)" stroke="#E795A8" stroke-width="2.5"/><ellipse cx="36" cy="48" rx="6" ry="10" transform="rotate(32 36 48)" fill="#FFFFFF" opacity=".7"/>`;
    if (kind === 'mascot') {
      content += '<ellipse cx="39" cy="80" rx="10" ry="6" fill="#F18DA8" opacity=".55"/><ellipse cx="89" cy="80" rx="10" ry="6" fill="#F18DA8" opacity=".55"/><ellipse cx="46" cy="66" rx="5" ry="6.5" fill="#533239"/><ellipse cx="82" cy="66" rx="5" ry="6.5" fill="#533239"/><circle cx="47" cy="64" r="1.8" fill="#FFFFFF"/><circle cx="83" cy="64" r="1.8" fill="#FFFFFF"/><path d="M57 81q7 8 14 0" stroke="#A34462" stroke-width="3.5" stroke-linecap="round"/><ellipse cx="31" cy="104" rx="12" ry="9" fill="url(#peach)" stroke="#E795A8" stroke-width="1.5"/><ellipse cx="97" cy="104" rx="12" ry="9" fill="url(#peach)" stroke="#E795A8" stroke-width="1.5"/>';
    } else {
      content += '<path d="M64 40c-9 14-9 30-5 42" stroke="#EBA2B5" stroke-width="2.5" stroke-linecap="round"/>';
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128" fill="none">${content}</svg>`;
}

async function main() {
  await writeSvgPng('group-peach-soda-neutral', referenceIcon('outline'));
  await writeSvgPng('user-peach-soda-neutral', referenceIcon('smile'));
  for (const [tab, artwork] of [['group', 'nav-circles.webp'], ['user', 'nav-mine.webp']]) {
    const image = await loadImage(path.join(root, 'assets/peach-soda', artwork));
    const canvas = createCanvas(SIZE, SIZE);
    canvas.getContext('2d').drawImage(image, 0, 0, SIZE, SIZE);
    fs.writeFileSync(path.join(OUT, `${tab}-peach-soda-selected.png`), canvas.toBuffer('image/png'));
  }
  console.log('Regenerated peach-soda navigation only; other themes untouched.');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
