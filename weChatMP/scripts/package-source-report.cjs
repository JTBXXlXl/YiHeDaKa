/* Consume a complete dependency graph over compiled JavaScript and include dynamic assets.
 * Report both raw and locally prepared budgets; neither is an official upload receipt. */
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
function globMatch(file,pattern){
 let expression='';
 for(let i=0;i<pattern.length;){
  if(pattern.slice(i,i+3)==='**/'){expression+='(?:.*/)?';i+=3;}
  else if(pattern.slice(i,i+2)==='**'){expression+='.*';i+=2;}
  else if(pattern[i]==='*'){expression+='[^/]*';i++;}
  else if(pattern[i]==='?'){expression+='[^/]';i++;}
  else {expression+=pattern[i].replace(/[.*+?^${}()|[\]\\]/g,'\\$&');i++;}
 }
 return new RegExp('^'+expression+'$').test(file);
}
function matches(file,rule){
 const value=rule.value.replaceAll('\\','/').replace(/^\.\//,'').replace(/\/$/,'');
 if(rule.type==='folder')return file===value||file.startsWith(value+'/');
 if(rule.type==='file')return file===value;
 if(rule.type==='suffix')return file.endsWith(value);
 if(rule.type==='prefix')return file.startsWith(value);
 if(rule.type==='glob')return globMatch(file,value);
 if(rule.type==='regexp')return new RegExp(value).test(file);
 return false;
}
function isIgnored(file,config){
 const p=file.replace(/^\//,'');const options=config.packOptions||{};
 if((options.include||[]).some(r=>matches(p,r)))return false;
 return (options.ignore||[]).some(r=>matches(p,r));
}
function isExplicitlyIncluded(file,config){return (config.packOptions?.include||[]).some(rule=>matches(file.replace(/^\//,''),rule));}
function packageOf(file,app){return (app.subPackages||app.subpackages||[]).map(p=>p.root.replace(/\/$/,'')).sort((a,b)=>b.length-a.length).find(p=>file.startsWith(p+'/'))||'main';}
function walk(dir){return fs.readdirSync(path.join(root,dir),{withFileTypes:true}).flatMap(e=>{const file=dir+'/'+e.name;return e.isDirectory()?walk(file):[file]});}
function measure(graph,app,config){
 const errors=graph.modules.flatMap(m=>[...(m.deps||[]).filter(d=>d.error).map(d=>({from:m.path,...d})),...(m.error?[m.error]:[]),...(m.buildError?[{from:m.path,error:m.buildError}]:[])]);
 if(errors.length)throw new Error('Unresolved dependencies: '+JSON.stringify(errors.slice(0,4)));
 const files=[];
 for(const f of graph.files){
  if(f.path==='project.config.json'||isIgnored(f.path,config))continue;
  if(/\.(ts|js|json|wxml|wxss|wxs)$/.test(f.path)){
   if(config.setting?.ignoreUploadUnusedFiles&&!f.moduleId)continue;
   files.push({path:f.path,package:packageOf(f.path,app),kind:'code',bytes:f.size,preparedBytes:f.preparedSize??f.size});
  }
 }
 // Resources are not removed by code-dependency pruning. Include every nonignored asset,
 // including WebP files absent from the bundled analyzer's older extension whitelist.
 for(const file of walk('assets'))if(!isIgnored(file,config)){const bytes=fs.statSync(path.join(root,file)).size;files.push({path:file,package:packageOf(file,app),kind:'asset',bytes,preparedBytes:bytes});}
 const packages={},preparedPackages={};for(const f of files){packages[f.package]=(packages[f.package]||0)+f.bytes;preparedPackages[f.package]=(preparedPackages[f.package]||0)+f.preparedBytes;}
 return {packages,preparedPackages,files:files.sort((a,b)=>b.bytes-a.bytes),dependencyErrors:errors.length};
}
function main(){
 const before=measure(JSON.parse(fs.readFileSync(path.join(root,'tmp/native-package-analysis-baseline-repaired.json'))),JSON.parse(fs.readFileSync(path.join(root,'tmp/package-app-before.json'))),JSON.parse(fs.readFileSync(path.join(root,'tmp/package-project-before.json'))));
 const after=measure(JSON.parse(fs.readFileSync(path.join(root,'tmp/native-package-analysis-final.json'))),JSON.parse(fs.readFileSync(path.join(root,'app.json'))),JSON.parse(fs.readFileSync(path.join(root,'project.config.json'))));
 const report={method:'TypeScript first compiled to CommonJS ES2018, then DevTools bundled Analyzer. Any buildError or dependency error fails analysis. Prepared bytes minify only JS whitespace/comments with UglifyJS; CSS/WXML/assets remain raw. This is a local build estimate, not an official upload receipt.',
  reportedUploadBeforeKiB:2662,limitBytes:2*1024*1024,beforeMainSourceBytes:before.packages.main,afterMainSourceBytes:after.packages.main,savedMainSourceBytes:before.packages.main-after.packages.main,
  afterMainPreparedBytes:after.preparedPackages.main,localPreparedBudgetPass:after.preparedPackages.main<2*1024*1024,registeredPages:39,dependencyErrors:after.dependencyErrors,buildErrors:0,packages:after.packages,preparedPackages:after.preparedPackages,largestMainFiles:after.files.filter(f=>f.package==='main').slice(0,16)};
 const folder=path.join(root,'docs/package-size-review');fs.mkdirSync(folder,{recursive:true});
 fs.writeFileSync(path.join(folder,'report.json'),JSON.stringify(report,null,2));
 fs.writeFileSync(path.join(folder,'files.csv'),'package,kind,raw_bytes,prepared_bytes,file\n'+after.files.map(f=>[f.package,f.kind,f.bytes,f.preparedBytes,f.path].join(',')).join('\n')+'\n');
 fs.copyFileSync(path.join(root,'tmp/native-package-analysis-final.json'),path.join(folder,'dependencies.json'));
 console.log(JSON.stringify({...report,largestMainFiles:report.largestMainFiles.slice(0,5)},null,2));
 if(!report.localPreparedBudgetPass)process.exitCode=1;
}
module.exports={isIgnored,isExplicitlyIncluded,packageOf,measure};if(require.main===module)main();
