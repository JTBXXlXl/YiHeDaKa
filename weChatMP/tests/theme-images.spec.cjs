const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { APP_THEMES, DEFAULT_THEME } = require('../.test-build/constants/themes.js');
const { themeImages } = require('../.test-build/constants/theme-images.js');
const { themeData } = require('../.test-build/utils/theme.js');
const root = path.resolve(__dirname,'..');

test('all 14 themes have four local, distinct and small placeholder resources', () => {
  const hashes = new Set();
  let total = 0;
  for (const theme of APP_THEMES) {
    const images = themeImages(theme.id);
    assert.deepEqual(themeData(theme).appThemeImages, images);
    for (const kind of ['cover','avatar','image','book']) {
      assert.ok(images[kind].startsWith('/assets/theme-placeholders/'+theme.id+'/'));
      const bytes = fs.readFileSync(path.join(root,images[kind]));
      assert.ok(bytes.length < 20000, images[kind]);
      const hash = crypto.createHash('sha256').update(bytes).digest('hex');
      assert.ok(!hashes.has(hash),images[kind]+' must have its own art');
      hashes.add(hash); total+=bytes.length;
    }
  }
  assert.equal(hashes.size,56);
  assert.ok(total < 150000, 'keep the entire asset set below 150 KB');
  assert.deepEqual(themeImages('__proto__'),themeImages(DEFAULT_THEME.id));
});

function component(name) {
  let options;
  global.Component = value => { options = value; };
  const file = require.resolve('../.test-build/components/'+name+'/index.js');
  delete require.cache[file]; require(file);
  const events=[];
  const data = { ...options.data };
  for(const [key,prop] of Object.entries(options.properties))data[key]=prop.value;
  const instance = { data, setData(patch){Object.assign(data,patch)}, triggerEvent(...args){events.push(args)} };
  const event = src => ({ currentTarget:{dataset:{src}}, detail:{ width:80, height:100 } });
  return { options, instance, data, events, event };
}
for (const name of ['theme-image','media-preview']) {
  test(name+': missing, broken, replacement and stale callbacks keep the correct image state', () => {
    const { options:o,instance:c,data:d,events,event }=component(name);
    assert.equal(d.status,'empty');
    d.src='https://example.invalid/first.jpg';o.observers.src.call(c,d.src);
    assert.equal(d.status,'loading');
    o.methods.loaded.call(c,event(d.src));assert.equal(d.status,'ready');
    o.observers.src.call(c,d.src);assert.equal(d.status,'ready','unchanged URL must not flash its fallback');
    const old=d.src;d.src='https://example.invalid/replacement.jpg';o.observers.src.call(c,d.src);
    o.methods.failed.call(c,event(old));assert.equal(d.status,'loading','ignore stale failures');
    o.methods.loaded.call(c,event(old));assert.equal(d.status,'loading','ignore stale loads');
    o.methods.failed.call(c,event(d.src));assert.equal(d.status,'error');
    assert.deepEqual(events.map(e=>e[0]),['load','error']);
    d.src='';o.observers.src.call(c,d.src);assert.equal(d.status,'empty');
    d.src='/assets/brand-logo.png';o.observers.src.call(c,d.src);o.methods.loaded.call(c,event(d.src));
    assert.equal(d.status,'ready','recover when a new valid image is provided');
  });
  test(name+': theme changes update only the fallback and retain a loaded real image', () => {
    const { options:o,instance:c,data:d,event }=component(name);
    d.src='/assets/brand-logo.png';o.observers.src.call(c,d.src);o.methods.loaded.call(c,event(d.src));
    for(const theme of APP_THEMES){
      for(const kind of name==='theme-image'?['avatar','cover','image','book']:['cover','image']){
        d.themeId=theme.id;d.kind=kind;o.observers['themeId, kind'].call(c,theme.id,kind);
        assert.equal(d.fallbackSrc,themeImages(theme.id)[kind]);
        assert.equal(d.status,'ready');assert.equal(d.src,'/assets/brand-logo.png');
      }
    }
  });
  test(name+': legacy default icons resolve to theme art without replacing real sources', () => {
    const { options:o,instance:c,data:d }=component(name);
    for (const value of [null, undefined, '']) {
      d.kind='avatar';d.src=value;o.observers.src.call(c,value);
      assert.equal(d.renderSrc,'');assert.equal(d.status,'empty');
    }
    d.kind='cover';d.src='/assets/icons/group.svg';o.observers.src.call(c,d.src);
    assert.equal(d.renderSrc,'');assert.equal(d.status,'empty');
    o.observers['themeId, kind'].call(c,'peach-soda','cover');
    assert.equal(d.fallbackSrc,themeImages('peach-soda').cover);
    d.kind='avatar';d.src='/assets/icons/user.svg';o.observers.src.call(c,d.src);
    assert.equal(d.renderSrc,'');
    d.src='/assets/brand-logo.png';o.observers.src.call(c,d.src);
    assert.equal(d.renderSrc,d.src);
  });
}
test('registered image slots receive an explicit page theme; QR codes remain native images', () => {
  const app=require('../app.json');
  assert.equal(app.usingComponents['theme-image'],'/components/theme-image/index');
  const routes=[...app.pages,...app.subPackages.flatMap(p=>p.pages.map(n=>p.root+'/'+n))];
  for(const route of routes){
    const text=fs.readFileSync(path.join(root,route+'.wxml'),'utf8');
    for(const [tag] of text.matchAll(/<(?:theme-image|media-preview)\b[^>]*>/g))assert.ok(tag.includes('theme-id="{{appThemeId}}"'),route);
  }
  assert.match(fs.readFileSync(path.join(root,'pages/invite-create/index.wxml'),'utf8'),/<image wx:if="\{\{miniCodePath\}\}"/);
});
