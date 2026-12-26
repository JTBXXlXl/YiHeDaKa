/* Native vector tab icons, rendered to PNG because WeChat tabBar requires raster files. */
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const { createCanvas, loadImage } = require(require.resolve('@napi-rs/canvas', { paths: [root, path.resolve(root, '../backend')] }));
async function main() {
  for (const selected of [false, true]) {
    const ink = selected ? '#29251F' : '#756A59';
    const yellow = selected ? '#F5D985' : '#FFF8E3';
    const sage = selected ? '#B8CCA0' : '#E8EDDD';
    const bear = `<circle cx="28" cy="29" r="8" fill="${yellow}"/><circle cx="68" cy="29" r="8" fill="${yellow}"/><rect x="22" y="27" width="52" height="49" rx="23" fill="#FFFEF9"/><path d="M48 28V17M48 21C36 22 33 12 38 11c8-2 11 8 10 10Zm1-2c0-10 13-14 14-8 0 6-9 9-14 8Z" fill="${sage}"/><circle cx="38" cy="49" r="2.5" fill="${ink}" stroke="none"/><circle cx="58" cy="49" r="2.5" fill="${ink}" stroke="none"/><path d="m45 55 3 2 3-2M48 57v5" fill="none"/><circle cx="30" cy="58" r="5" fill="#E99483" stroke="none"/><circle cx="66" cy="58" r="5" fill="#E99483" stroke="none"/>`;
    const group = `<circle cx="48" cy="28" r="13" fill="${yellow}"/><circle cx="24" cy="39" r="10" fill="${sage}"/><circle cx="72" cy="39" r="10" fill="${selected ? '#B8CDE1' : '#E5EBED'}"/><path d="M9 76V65a15 15 0 0 1 30 0v11ZM57 76V65a15 15 0 0 1 30 0v11Z" fill="${sage}"/><path d="M27 79V65a21 21 0 0 1 42 0v14Z" fill="${yellow}"/><path d="m43 31 5 3 5-3" fill="none"/>`;
    for (const [name, body] of [['user', bear], ['group', group]]) {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><g stroke="${ink}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">${body}</g></svg>`;
      const base = path.join(root, 'assets/tab', `${name}-grow-together-${selected ? 'selected' : 'neutral'}`);
      fs.writeFileSync(base + '.svg', svg);
      const canvas = createCanvas(96, 96);
      canvas.getContext('2d').drawImage(await loadImage(Buffer.from(svg)), 0, 0);
      fs.writeFileSync(base + '.png', canvas.toBuffer('image/png'));
    }
  }
  console.log('Generated four cartoon tab icons.');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
