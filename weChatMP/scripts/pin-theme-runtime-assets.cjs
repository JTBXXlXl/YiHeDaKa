/* Run npm run test:compile first; pin dynamic assets without forcing authoring files. */
const fs=require('node:fs'),path=require('node:path');
const {themeRuntimeAssets,assertReleaseImageFormat}=require('./lib/theme-runtime-assets.cjs');
const {isIgnored,isExplicitlyIncluded}=require('./package-source-report.cjs');
const root=path.resolve(__dirname,'..');
const file=path.join(root,'project.config.json'),config=JSON.parse(fs.readFileSync(file,'utf8'));
const include=config.packOptions.include;
for(const value of ['assets/icons','assets/theme-icons','assets/login','assets/peach-soda/stickers']){
  if(!include.some(r=>r.type==='folder'&&r.value===value))include.push({type:'folder',value});
}
const assets=themeRuntimeAssets();
for(const value of assets){
  assertReleaseImageFormat(value);
  if(!fs.existsSync(path.join(root,value)))throw new Error('Missing runtime theme asset: '+value);
  if(!isExplicitlyIncluded(value,config))include.push({type:'file',value});
  if(isIgnored(value,config))throw new Error('Runtime theme asset is ignored: '+value);
}
fs.writeFileSync(file,JSON.stringify(config,null,2)+'\n');
const out=path.join(root,'docs/theme-asset-packaging');fs.mkdirSync(out,{recursive:true});
const report={scope:'Explicit upload inclusion of current runtime theme assets; no authoring-only peach JPGs or navigation source SVG/WebPs forced into the upload.',assets:assets.map(file=>({file,bytes:fs.statSync(path.join(root,file)).size,explicitlyIncluded:isExplicitlyIncluded(file,config)}))};
fs.writeFileSync(path.join(out,'required-files.json'),JSON.stringify(report,null,2));
console.log('Explicitly retained '+assets.length+' runtime theme resources.');
