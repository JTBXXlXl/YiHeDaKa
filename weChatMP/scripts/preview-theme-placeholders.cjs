const fs = require('node:fs');
const path = require('node:path');
const root=path.resolve(__dirname,'..');
const { createCanvas,loadImage }=require(require.resolve('@napi-rs/canvas',{paths:[root,path.resolve(root,'../backend')]}));
const { APP_THEMES }=require('../.test-build/constants/themes.js');
const { themeImages }=require('../.test-build/constants/theme-images.js');
async function main(){
  const canvas=createCanvas(1320,1590),ctx=canvas.getContext('2d');
  ctx.fillStyle='#FAFAFC';ctx.fillRect(0,0,1320,1590);ctx.fillStyle='#383541';ctx.font='bold 28px Microsoft YaHei';ctx.fillText('14 套主题 · 默认封面 / 头像 / 图片 / 书籍',32,43);
  for(let i=0;i<APP_THEMES.length;i++){
    const t=APP_THEMES[i],x=24+(i%2)*648,y=68+Math.floor(i/2)*216;
    ctx.fillStyle='#FFFFFF';ctx.beginPath();ctx.roundRect(x,y,624,198,16);ctx.fill();
    ctx.fillStyle=t.strong;ctx.font='bold 19px Microsoft YaHei';ctx.fillText(t.name,x+18,y+29);
    const boxes=[[18,48,192,128],[230,65,88,88],[340,52,120,120],[480,48,96,128]];
    for(const [j,kind]of ['cover','avatar','image','book'].entries()){
      const image=await loadImage(path.join(root,themeImages(t.id)[kind]));const [dx,dy,w,h]=boxes[j];ctx.save();ctx.beginPath();ctx.roundRect(x+dx,y+dy,w,h,kind==='avatar'?44:10);ctx.clip();ctx.fillStyle=t.background;ctx.fillRect(x+dx,y+dy,w,h);const scale=Math.min(w/image.width,h/image.height),iw=image.width*scale,ih=image.height*scale;ctx.drawImage(image,x+dx+(w-iw)/2,y+dy+(h-ih)/2,iw,ih);ctx.restore();
    }
  }
  fs.mkdirSync(path.join(root,'docs/theme-placeholders'),{recursive:true});fs.writeFileSync(path.join(root,'docs/archive/design/theme-placeholders/overview.png'),canvas.toBuffer('image/png'));
}
main().catch(e=>{console.error(e);process.exitCode=1});
