const { it } = require('node:test');
const assert = require('node:assert/strict');
let definition;
global.Component = value => { definition = value; };
require('../.test-build/components/media-preview/index.js');
function instance() {
 const p = { data: structuredClone(definition.data), ...definition.methods, triggerEvent() {} };
 p.setData = patch => Object.assign(p.data, patch);
 p.observe = value => { p.data.src = value; definition.observers.src.call(p, value); };
 p.load = () => p.loaded({ currentTarget: { dataset: { src: p.data.src } }, detail: {} });
 return p;
}
it('resending unchanged image URLs preserves every loaded thumbnail', () => {
 const images = ['/one.jpg','/two.jpg','/three.jpg'].map(url => {
  const p = instance(); p.observe(url); p.load(); return p;
 });
 images.forEach((p, i) => p.observe(['/one.jpg','/two.jpg','/three.jpg'][i]));
 assert.deepEqual(images.map(p => p.data.status), ['ready','ready','ready']);
});
it('changing or clearing a URL updates the loading state', () => {
 const p = instance(); p.observe('/old.jpg'); p.load();
 p.observe('/new.jpg'); assert.equal(p.data.status, 'loading');
 p.observe(''); assert.equal(p.data.status, 'empty');
});
