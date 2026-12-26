const { it } = require('node:test');
const assert = require('node:assert/strict');
const { installAppShare } = require('../.test-build/utils/share.js');

it('adds both share handlers and menus while preserving page lifecycle context', () => {
  let registered;
  let menu;
  global.Page = (options) => { registered = options; };
  global.Page.extension = 'preserved';
  global.wx = { showShareMenu: (options) => { menu = options; } };
  installAppShare();
  assert.equal(Page.extension, 'preserved');
  Page({ onShow() { this.shown = true; } });
  const instance = {};
  registered.onShow.call(instance);
  assert.equal(instance.shown, true);
  assert.deepEqual(menu.menus, ['shareAppMessage', 'shareTimeline']);
  assert.equal(registered.onShareAppMessage().path, '/pages/circles/index');
  assert.equal(registered.onShareAppMessage().imageUrl, '/assets/brand-logo.png');
  assert.equal(registered.onShareTimeline().imageUrl, '/assets/brand-logo.png');
  assert.equal(Object.hasOwn(registered.onShareTimeline(), 'query'), false);
});

it('preserves custom invitation sharing and supports pages without onShow', () => {
  let registered;
  global.Page = (options) => { registered = options; };
  global.wx = {};
  installAppShare();
  const onShareAppMessage = function () { return this.card; };
  const onShareTimeline = () => ({ title: '自定义朋友圈' });
  Page({ onShareAppMessage, onShareTimeline });
  assert.equal(registered.onShareAppMessage, onShareAppMessage);
  assert.equal(registered.onShareTimeline, onShareTimeline);
  const card = { title: '圈子邀请', path: '/pages/invite/index?code=test' };
  assert.equal(registered.onShareAppMessage.call({ card }), card);
  assert.doesNotThrow(() => registered.onShow.call({}));
});
