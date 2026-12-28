const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const {APP_THEMES}=require('../.test-build/constants/themes.js');
const {createCanvas,loadImage}=require(require.resolve('@napi-rs/canvas',{paths:[root,path.resolve(root,'../backend')]}));
async function main(){
 const width=1048,height=2276,canvas=createCanvas(width,height),ctx=canvas.getContext('2d');
 ctx.fillStyle='#F2F3F7';ctx.fillRect(0,0,width,height);ctx.fillStyle='#373441';ctx.font='bold 26px Microsoft YaHei';ctx.fillText('14 个主题 · 登录页原生效果',24,40);
 for(let i=0;i<APP_THEMES.length;i++){
  const t=APP_THEMES[i],x=24+(i%4)*256,y=66+Math.floor(i/4)*550;
  ctx.fillStyle=t.strong;ctx.font='bold 16px Microsoft YaHei';ctx.fillText(t.name,x,y+18);
  const image=await loadImage(path.join(root,'docs/login-redesign/native',t.id+'-ready.png'));
  ctx.save();ctx.beginPath();ctx.roundRect(x,y+30,232,502,20);ctx.clip();ctx.drawImage(image,x,y+30,232,502);ctx.restore();
 }
 fs.writeFileSync(path.join(root,'docs/archive/design/login-redesign/overview.png'),canvas.toBuffer('image/png'));
}
main().catch(e=>{console.error(e);process.exitCode=1});
