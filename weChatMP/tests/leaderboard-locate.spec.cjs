const { it } = require('node:test');
const assert = require('node:assert/strict');
global.wx = { getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }), getStorageSync: () => '', setStorageSync() {}, removeStorageSync() {} };
const { authStore } = require('../.test-build/stores/auth.js');
let definition;
global.Page = value => { definition = value; };
require('../.test-build/pages/completion-leaderboard/index.js');
function setup() {
  const scrolls = [], toasts = [];
  wx.nextTick = fn => fn();
  wx.pageScrollTo = value => scrolls.push(value);
  wx.showToast = value => toasts.push(value.title);
  authStore.setState({ isAuthenticated: true, user: { id: 'self' } });
  const page = { ...definition, data: structuredClone(definition.data) };
  page.setData = patch => Object.assign(page.data, patch);
  return { page, scrolls, toasts };
}
it('locates an already loaded personal row', async () => {
  const { page, scrolls } = setup();
  page.data.rows = [{ isMe: true }];
  await page.locateMyRank();
  assert.equal(scrolls[0].selector, '#my-rank-row');
  assert.equal(page.data.locating, false);
});
it('loads later pages before scrolling to the personal row', async () => {
  const { page, scrolls } = setup();
  page.data.hasMore = true;
  let calls = 0;
  page.fetchBoard = async () => { calls++; page.nextPage++; if (calls === 2) page.data.rows = [{ isMe: true }]; };
  await page.locateMyRank();
  assert.equal(calls, 2);
  assert.equal(scrolls.length, 1);
});
it('stops pagination on failure without scrolling', async () => {
  const { page, scrolls, toasts } = setup();
  page.data.hasMore = true;
  page.fetchBoard = async () => { page.data.error = 'network'; };
  await page.locateMyRank();
  assert.equal(scrolls.length, 0);
  assert.equal(toasts.length, 1);
  assert.equal(page.data.locating, false);
});
it('reports an absent personal rank', async () => {
  const { page, scrolls, toasts } = setup();
  await page.locateMyRank();
  assert.equal(scrolls.length, 0);
  assert.equal(toasts.length, 1);
});

