const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

function selectors(css) {
  return [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{[^{}]*\}/g)]
    .flatMap(match => match[1].trim().split(',').map(value => value.trim()));
}

test('both peach tabs use the raised selected state and distinct transparent artwork', () => {
  const template = fs.readFileSync(path.join(root, 'custom-tab-bar/index.wxml'), 'utf8');
  assert.match(template, /peachMode && selected === index \? 'tab-icon--pop'/);
  const images = ['group', 'user'].map(name => fs.readFileSync(path.join(root, 'assets/tab', name + '-peach-soda-selected.png')));
  for (const png of images) {
    assert.equal(png.readUInt32BE(16), 128);
    assert.equal(png.readUInt32BE(20), 128);
    assert.equal(png[25], 6, 'RGBA icon preserves transparency around the protruding mascot');
  }
  assert.notDeepEqual(images[0], images[1], 'circle companion and personal mascot remain identifiable');
});

test('every peach V3 rule requires the exact theme id, including tab and scene overrides', () => {
  const page = fs.readFileSync(path.join(root, 'styles/peach-soda-v3.wxss'), 'utf8');
  const tab = fs.readFileSync(path.join(root, 'custom-tab-bar/index.wxss'), 'utf8').split('/* Approved reference:')[1]?.replace(/^[\s\S]*?\*\//, '');
  const scene = fs.readFileSync(path.join(root, 'components/theme-scene/index.wxss'), 'utf8').split('/* Peach-only header.')[1]?.replace(/^[\s\S]*?\*\//, '');
  assert.ok(tab && scene, 'component overrides are isolated blocks');
  for (const selector of selectors(page)) assert.match(selector, /^\.page\.v4-page\.v4-light-page\.cartoon-theme\.cartoon-theme--peach-soda\[class\](?:[ .:#]|$)/, selector);
  for (const selector of selectors(tab)) assert.match(selector, /^\.tabbar--peach-soda\.tabbar--peach(?:[ .:#]|$)/, selector);
  for (const selector of selectors(scene)) assert.match(selector, /^\.theme-scene--peach-soda(?:[ .:#]|$)/, selector);
});

test('a mounted scene switches from peach back to the original scene without changing its content', () => {
  let themeId = 'grow-together';
  global.wx = { getStorageSync: () => themeId };
  let options;
  global.Component = value => { options = value; };
  const componentPath = '../.test-build/components/theme-scene/index.js';
  delete require.cache[require.resolve(componentPath)];
  require(componentPath);
  const component = {
    data: { ...options.data, scene: 'shield', title: '现有标题', subtitle: '现有副标题', compact: true },
    setData(patch) { Object.assign(this.data, patch); },
  };
  const refresh = () => options.methods.refreshArt.call(component);
  refresh();
  assert.equal(component.data.peachMode, false);
  assert.equal(component.data.artSrc, '/assets/cartoon/shield.jpg');
  themeId = 'peach-soda';
  refresh();
  assert.equal(component.data.peachMode, true);
  assert.equal(component.data.artSrc, '/assets/peach-soda/reader.png');
  assert.ok(fs.statSync(path.join(root, component.data.artSrc)).size < 50 * 1024);
  for (const id of ['grow-together', 'mint', 'rose', 'lavender']) {
    themeId = id;
    refresh();
    assert.equal(component.data.peachMode, false);
    assert.equal(component.data.artSrc, '/assets/cartoon/shield.jpg');
    assert.equal(component.data.title, '现有标题');
    assert.equal(component.data.subtitle, '现有副标题');
    assert.equal(component.data.compact, true);
  }
  component.refreshArt = refresh;
  component.data.themeId = 'peach-soda';
  options.observers['scene, themeId'].call(component);
  assert.equal(component.data.peachMode, true, 'theme property updates an already-mounted scene');
  themeId = 'peach-soda';
  component.data.themeId = 'grow-together';
  options.observers['scene, themeId'].call(component);
  assert.equal(component.data.peachMode, false, 'page theme property takes priority over stale storage');
  assert.equal(component.data.artSrc, '/assets/cartoon/shield.jpg');
});
