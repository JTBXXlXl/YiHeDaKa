const { test } = require('node:test');
const assert = require('node:assert/strict');
const { APP_THEMES, DEFAULT_THEME, INITIAL_THEME, themeStyle } = require('../.test-build/constants/themes.js');
const { THEME_STORAGE_KEY, getTheme, setTheme, installAppTheme } = require('../.test-build/utils/theme.js');

function environment() {
  const storage = new Map();
  const chrome = [];
  global.wx = {
    getStorageSync: key => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, value),
    setNavigationBarColor: value => chrome.push(['nav', value]),
    setBackgroundColor: value => chrome.push(['background', value]),
    setTabBarStyle: value => chrome.push(['tab', value]),
  };
  const page = route => ({ route, data: {}, setData(patch) { Object.assign(this.data, patch); } });
  const pages = [page('pages/profile/index'), page('pages/themes/index')];
  global.getCurrentPages = () => pages;
  return { storage, chrome, pages };
}

test('new guests start with cartoon while unknown and unreadable preferences safely use V4', () => {
  const { storage } = environment();
  assert.equal(getTheme(), INITIAL_THEME);
  storage.set(THEME_STORAGE_KEY, 'not-a-theme');
  assert.equal(getTheme(), DEFAULT_THEME);
  wx.getStorageSync = () => { throw new Error('unavailable'); };
  assert.equal(getTheme(), DEFAULT_THEME);
});

test('applying a theme persists only appearance and updates the whole navigation stack', () => {
  const { storage, pages, chrome } = environment();
  storage.set('easyhe_access_token', 'existing-session');
  assert.equal(setTheme('mint'), true);
  assert.equal(storage.get(THEME_STORAGE_KEY), 'mint');
  assert.equal(storage.get('easyhe_access_token'), 'existing-session');
  assert.equal(getTheme().id, 'mint');
  for (const page of pages) {
    assert.equal(page.data.appThemeId, 'mint');
    assert.match(page.data.appThemeStyle, /--color-primary-strong:#216858/);
    assert.equal(page.data.appThemeControl, '#368673');
    assert.equal(page.data.appThemeIcons.shield, '/assets/theme-icons/mint/shield.svg');
    assert.equal(page.data.appThemeIcons['media-placeholder'], '/assets/theme-icons/mint/media-placeholder.svg');
  }
  assert.equal(chrome.find(([type]) => type === 'nav')[1].backgroundColor, '#F6FAF8');
});

test('invalid themes and failed persistence leave all visible and cached pages untouched', () => {
  const { pages, storage } = environment();
  assert.equal(setTheme('__proto__'), false);
  wx.setStorageSync = () => { throw new Error('storage full'); };
  assert.equal(setTheme('sky'), false);
  assert.equal(storage.has(THEME_STORAGE_KEY), false);
  assert.deepEqual(pages.map(page => page.data), [{}, {}]);
});

test('theme lifecycle preserves handlers, load query, this, return values and Page extensions', () => {
  const { storage, chrome } = environment();
  let registered;
  global.Page = options => { registered = options; };
  Page.extension = 'preserved';
  installAppTheme();
  const handler = () => 'existing';
  Page({ data: { businessValue: 3 }, handler,
    onLoad(query) { this.query = query; return 'loaded'; },
    onShow() { this.shown = true; return 'shown'; },
  });
  assert.equal(Page.extension, 'preserved');
  assert.equal(registered.handler, handler);
  const page = { route: 'pages/profile/index', data: registered.data, setData(patch) { Object.assign(this.data, patch); } };
  assert.equal(registered.onLoad.call(page, { id: 'plan-1' }), 'loaded');
  assert.deepEqual(page.query, { id: 'plan-1' });
  storage.set(THEME_STORAGE_KEY, 'sky');
  assert.equal(registered.onShow.call(page), 'shown');
  assert.equal(page.data.businessValue, 3);
  assert.equal(page.data.appThemeId, 'sky');
  assert.equal(chrome.find(([type]) => type === 'tab')[1].selectedColor, '#315E9D');
});

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16) / 255)
    .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  return .2126 * r + .7152 * g + .0722 * b;
}
function contrast(a, b) {
  const values = [luminance(a), luminance(b)].sort((a, b) => b - a);
  return (values[0] + .05) / (values[1] + .05);
}

test('simple and cartoon themes keep readable buttons, labels and visible checked controls', () => {
  assert.equal(APP_THEMES.filter(theme => theme.category === 'simple').length, 12);
  assert.equal(new Set(APP_THEMES.map(theme => theme.id)).size, APP_THEMES.length);
  for (const theme of APP_THEMES) {
    assert.ok(contrast(theme.button, '#FFFFFF') >= 4.5, theme.id + ' action text');
    assert.ok(contrast(theme.strong, theme.soft) >= 4.5, theme.id + ' selection text');
    assert.ok(contrast(theme.control, '#FFFFFF') >= 3, theme.id + ' checked control');
    if (theme.category !== 'cartoon') assert.match(themeStyle(theme), /--color-button-surface:#FFFFFF/);
    else if (theme.id === 'peach-soda') assert.match(themeStyle(theme), /--color-button-surface:#FFB7C5/);
    else assert.match(themeStyle(theme), /--color-button-surface:#F5D985/);
    assert.doesNotMatch(themeStyle(theme), /undefined|NaN/);
  }
});

test('previewing a card writes nothing; applying remembers it; a new page restores it', async () => {
  const { storage } = environment();
  let options;
  global.Page = definition => { options = definition; };
  require('../.test-build/pages/themes/index.js');
  const instance = () => ({ ...options, data: { ...options.data }, setData(patch) { Object.assign(this.data, patch); } });
  const page = instance();
  page.onShow();
  page.selectTheme({ currentTarget: { dataset: { id: 'teal' } } });
  assert.equal(page.data.preview.id, 'teal');
  assert.equal(page.data.canApply, true);
  assert.equal(storage.has(THEME_STORAGE_KEY), false);
  await page.applyTheme();
  assert.equal(storage.get(THEME_STORAGE_KEY), 'teal');
  assert.equal(page.data.activeId, 'teal');
  assert.equal(page.data.canApply, false);
  const reopened = instance();
  reopened.onShow();
  assert.equal(reopened.data.preview.id, 'teal');
});
