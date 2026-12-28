/* Resize approved generated art; no redrawing or recoloring. */
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const { createCanvas, loadImage } = require(require.resolve('@napi-rs/canvas', { paths:[root, path.resolve(root,'../backend')] }));
async function main() {
  const entries = JSON.parse(fs.readFileSync(path.join(root,'docs/archive/design/theme-placeholders/generated-art.json'),'utf8'));
  for (const entry of entries) {
    const image = await loadImage(entry.source);
    const width = entry.kind === 'cover' ? 480 : entry.kind === 'avatar' ? 256 : 320;
    const height = Math.round(width * image.height / image.width);
    const canvas = createCanvas(width,height);
    canvas.getContext('2d').drawImage(image,0,0,width,height);
    const out = path.join(root, 'assets/theme-placeholders',entry.theme,entry.kind+'.webp');
    fs.mkdirSync(path.dirname(out),{recursive:true});
    fs.writeFileSync(out,canvas.toBuffer('image/webp',82));
    console.log(entry.theme,entry.kind,width,height,fs.statSync(out).size);
  }
  // WebP files are authoring intermediates. Release paths use JPG/PNG.
  require('node:child_process').execFileSync('python', [path.join(root,'scripts/convert-cartoon-release-art.py')], {stdio:'inherit'});
}
main().catch(e=>{console.error(e);process.exitCode=1});
