/* Isolated DevTools image decode probe. No application login, API or user storage. */
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),project=path.join(root,'tmp/theme-release-image-check');
const {themeRuntimeAssets}=require('./lib/theme-runtime-assets.cjs');
const assets=themeRuntimeAssets();
function write(file,text){const target=path.join(project,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,text);}
function prepare(){
  for(const file of assets){const target=path.join(project,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(root,file),target);}
  const config=JSON.parse(fs.readFileSync(path.join(root,'project.config.json'),'utf8'));
  config.projectname='主题资源-离线图片加载检查';config.setting.useCompilerPlugins=[];
  write('project.config.json',JSON.stringify(config,null,2));
  write('app.json',JSON.stringify({pages:['probe/index'],window:{navigationBarTitleText:'主题图片加载检查'},lazyCodeLoading:'requiredComponents'}));
  write('app.js','App({});');write('app.wxss','page { background:#fff; }');
  write('probe/index.json','{}');
  write('probe/index.wxss','image { width:60px;height:60px;display:inline-block; }');
  write('probe/index.wxml','<view><image wx:for="{{files}}" wx:key="*this" src="{{item}}" data-src="{{item}}" bindload="loaded" binderror="failed" mode="aspectFit" /></view>');
  write('probe/index.js',`Page({data:{files:[],results:{}},start(files){this.setData({files,results:{}})},loaded(e){this.record(e,true)},failed(e){this.record(e,false)},record(e,ok){const results={...this.data.results,[e.currentTarget.dataset.src]:{ok,detail:e.detail}};this.setData({results})}});`);
  console.log('Prepared isolated image probe:',project);
}
async function verify(){
  const auto=require('miniprogram-automator');
  require('miniprogram-automator/out/MiniProgram').default.prototype.checkVersion=async()=>{};
  const app=await auto.connect({wsEndpoint:process.env.THEME_PROBE_WS||'ws://127.0.0.1:9472'});
  const results=[];
  try{
    const route=await app.evaluate(()=>getCurrentPages()[0].route);assert.equal(route,'probe/index');
    for(let offset=0;offset<assets.length;offset+=40){
      const files=assets.slice(offset,offset+40).map(file=>'/'+file);
      await app.evaluate(files=>getCurrentPages()[0].start(files),files);
      let received={};const deadline=Date.now()+15000;
      while(Date.now()<deadline){received=await app.evaluate(()=>getCurrentPages()[0].data.results);if(Object.keys(received).length===files.length)break;await new Promise(resolve=>setTimeout(resolve,250));}
      for(const file of files)results.push({file:file.slice(1),...(received[file]||{ok:false,detail:'image event timeout'})});
      console.log(`Loaded ${Math.min(offset+40,assets.length)}/${assets.length}`);
    }
    const failed=results.filter(result=>!result.ok),out=path.join(root,'docs/archive/reports/theme-asset-packaging/runtime-image-load.json');
    fs.mkdirSync(path.dirname(out),{recursive:true});
    fs.writeFileSync(out,JSON.stringify({scope:'DevTools isolated native image component load events; not experience-version phone verification or full-page visual review.',total:results.length,failures:failed.length,results},null,2));
    assert.deepEqual(failed,[]);console.log('All runtime image load events passed.');
  }finally{await app.disconnect();}
}
if(process.argv.includes('--prepare'))prepare();else verify().catch(error=>{console.error(error);process.exitCode=1});
