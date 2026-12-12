const { it } = require('node:test');
const assert = require('node:assert/strict');
global.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  getStorageSync: () => '', setStorageSync: () => {}, removeStorageSync: () => {},
};
const { authStore } = require('../.test-build/stores/auth.js');
const { groupService } = require('../.test-build/services/groups.js');
const media = require('../.test-build/services/profile-media.js');
let definition;
global.Page = (page) => { definition = page; };
require('../.test-build/pages/circles/index.js');
function instance() {
  const page = { ...definition, data: structuredClone(definition.data), patches: [] };
  page.setData = (patch) => { page.patches.push(patch); Object.assign(page.data, patch); };
  return page;
}

it('renders circle text before images finish and downloads only four mine/five recommended covers', async () => {
  authStore.setState({ user: { id: 'u1' } });
  const items = Array.from({ length: 30 }, (_, i) => ({ id: `g${i}`, name: `圈${i}`, coverFileId: `f${i}` }));
  groupService.mine = async () => ({ items: items.slice(0, 20) });
  groupService.search = async () => ({ items, page: 1, pageSize: 30, total: 30 });
  const calls = [];
  const finishes = [];
  media.resolvePreviewUrl = (id) => {
    calls.push(id);
    return new Promise((resolve) => finishes.push(resolve));
  };
  const page = instance();
  await Promise.all([page.loadMine(), page.loadRecommend()]);
  assert.equal(page.data.loading, false);
  assert.equal(page.data.recommendLoading, false);
  assert.equal(page.data.previewItems[0].name, '圈0');
  assert.equal(page.data.recommendItems.length, 5);
  assert.equal(calls.length, 9);
  const count = page.patches.length;
  page.onHide();
  finishes.forEach((resolve) => resolve('wxfile://late.jpg'));
  await Promise.resolve();
  assert.equal(page.patches.length, count, 'hidden pages must ignore stale cover results');
});

it('filters joined circles before requesting recommended images', async () => {
  const items = Array.from({ length: 30 }, (_, i) => ({
    id: `g${i}`, name: `圈${i}`, coverFileId: `f${i}`, myRole: i < 25 ? 'MEMBER' : undefined,
  }));
  groupService.search = async () => ({ items, page: 1, pageSize: 30, total: 30 });
  const calls = [];
  media.resolvePreviewUrl = async (id) => { calls.push(id); return '/cover.jpg'; };
  const page = instance();
  await page.loadRecommend();
  assert.deepEqual(calls, ['f25', 'f26', 'f27', 'f28', 'f29']);
});

it('continues to the next page when the first page contains only joined circles', async () => {
  const pages = [];
  groupService.search = async (_query, page) => {
    pages.push(page);
    const items = Array.from({ length: page === 1 ? 30 : 5 }, (_, i) => ({
      id: `g${(page - 1) * 30 + i}`,
      name: `圈${i}`,
      coverFileId: `f${(page - 1) * 30 + i}`,
      myRole: page === 1 ? 'MEMBER' : undefined,
    }));
    return { items, page, pageSize: 30, total: 35 };
  };
  media.resolvePreviewUrl = async () => '/cover.jpg';
  const page = instance();
  await page.loadRecommend();
  assert.deepEqual(pages, [1, 2]);
  assert.deepEqual(page.data.recommendItems.map((item) => item.id), ['g30', 'g31', 'g32', 'g33', 'g34']);
});
