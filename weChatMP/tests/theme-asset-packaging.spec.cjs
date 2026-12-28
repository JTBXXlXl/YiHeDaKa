const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const config=require('../project.config.json');
const {themeRuntimeAssets,literalAssetPaths,assertReleaseImageFormat}=require('../scripts/lib/theme-runtime-assets.cjs');
const {isIgnored,isExplicitlyIncluded}=require('../scripts/package-source-report.cjs');
const {CARTOON_SCENE_ART,PEACH_SCENE_ART,themeSceneArt}=require('../.test-build/constants/theme-art.js');
test('all dynamically selected theme resources are explicitly included, not merely absent from ignore rules',()=>{
  for(const file of themeRuntimeAssets()){
    assertReleaseImageFormat(file);
    assert.ok(fs.existsSync(file),file);
    assert.equal(isExplicitlyIncluded(file,config),true,file+' must survive release pruning');
    assert.equal(isIgnored(file,config),false,file);
  }
});
test('unsupported local image references cannot disappear from the format audit',()=>{
  const files=literalAssetPaths('<image src="/assets/new/avatar.avif"/><image src="assets/new/cover.heic"/> const src="/assets/new/art.webp";');
  assert.deepEqual(files,['assets/new/avatar.avif','assets/new/cover.heic','assets/new/art.webp']);
  for(const file of files)assert.throws(()=>assertReleaseImageFormat(file),/Unsupported local release image format/);
});
test('folder inclusion cannot silently ship unsupported image formats',()=>{
  function visit(directory){
    for(const entry of fs.readdirSync(directory,{withFileTypes:true})){
      const file=directory+'/'+entry.name;
      if(entry.isDirectory())visit(file);
      else if(!isIgnored(file,config))assertReleaseImageFormat(file);
    }
  }
  visit('assets');
});
test('runtime resources occur in the native release file list, not only the source filesystem',()=>{
  const graph=require('../docs/theme-asset-packaging/current/dependencies.json');
  const nativeFiles=new Map(graph.files.filter(file=>!file.ignored).map(file=>[file.path,file]));
  for(const file of themeRuntimeAssets()){
    assert.ok(!file.endsWith('.webp'),'package assets use release-supported formats: '+file);
    assert.ok(nativeFiles.has(file),'native package file list omitted '+file);
    assert.equal(nativeFiles.get(file).size,fs.statSync(file).size,'native asset listing must match current bytes: '+file);
  }
  for(const theme of ['grow-together','peach-soda'])for(const kind of ['avatar','cover','image']){
    const file=`assets/theme-placeholders/${theme}/${kind}.webp`;
    assert.equal(isExplicitlyIncluded(file,config),false,file);
    assert.equal(isIgnored(file,config),true,file);
  }
  assert.equal(isIgnored('assets/peach-soda/reader.webp',config),true);
});
test('all eight original scene stickers and peach art keep their exact paths with a safe unknown-scene fallback',()=>{
  for(const [scene,art]of Object.entries(CARTOON_SCENE_ART)){
    assert.equal(themeSceneArt(scene,'grow-together'),art);
    assert.equal(themeSceneArt(scene,'peach-soda'),PEACH_SCENE_ART);
  }
  for(const scene of ['missing','__proto__','toString',''])assert.equal(themeSceneArt(scene,'grow-together'),CARTOON_SCENE_ART.garden);
});
test('pinning runtime stickers does not reintroduce unused duplicate art or authoring-only navigation files',()=>{
  for(const file of ['assets/peach-soda/garden.jpg','assets/peach-soda/cozy.jpg','assets/peach-soda/nav-mine.webp','assets/peach-soda/nav-circles.webp','assets/tab/user-peach-soda-selected.svg']){
    assert.equal(isExplicitlyIncluded(file,config),false,file);
    assert.equal(isIgnored(file,config),true,file);
  }
});
test('the peach decoration layer is visible and every individual sticker is shipped explicitly',()=>{
  const css=fs.readFileSync('styles/peach-soda-v3.wxss','utf8');
  assert.match(css,/\.cartoon-theme--peach-soda\[class\]\.circles-page \.recommend-stickers\s*\{\s*display:\s*block;/);
  for(const name of ['bubble','heart','star','bow','peach']){
    const file=`assets/peach-soda/stickers/${name}.svg`;
    assert.ok(themeRuntimeAssets().includes(file));assert.equal(isExplicitlyIncluded(file,config),true);
  }
});
