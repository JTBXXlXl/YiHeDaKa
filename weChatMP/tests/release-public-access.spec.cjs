const { it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const storage = new Map();
const calls = [];
const circle = { id: 'g1', name: '公开圈子', visibility: 'DISCOVERABLE', status: 'ACTIVE',
  joinPolicy: 'DIRECT', memberCount: 1, coverUrl: 'https://images.example/cover.jpg' };
let respond;
global.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release', version: 'audit' } }),
  getStorageSync: key => storage.get(key) || '', setStorageSync: (key, value) => storage.set(key, value),
  removeStorageSync: key => storage.delete(key), getStorageInfoSync: () => ({ keys: [...storage.keys()] }),
  request(options) { calls.push(options); respond(options); },
  showToast() {}, reLaunch() { throw new Error('Public browsing must not redirect to login'); },
};
global.getCurrentPages = () => [];
const { authStore } = require('../.test-build/stores/auth.js');
const { groupService } = require('../.test-build/services/groups.js');
const { checkinFeedService } = require('../.test-build/services/checkin-feed.js');
const { completionLeaderboardService } = require('../.test-build/services/completion-leaderboard.js');
const media = require('../.test-build/services/profile-media.js');
const originalPreview = media.resolvePreviewUrl;
const { request } = require('../.test-build/services/http.js');
const definitions = {};
for (const name of ['circles', 'group-search', 'group-detail', 'completion-leaderboard']) {
  global.Page = definition => { definitions[name] = definition; };
  require(`../.test-build/pages/${name}/index.js`);
}
function instance(name) {
  const definition = definitions[name];
  const page = { ...definition, data: structuredClone(definition.data) };
  page.setData = patch => {
    for (const [key, value] of Object.entries(patch)) {
      const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.');
      let target = page.data;
      for (const part of parts.slice(0, -1)) target = target[part];
      target[parts.at(-1)] = value;
    }
  };
  return page;
}
beforeEach(() => {
  calls.length = 0;
  authStore.clearSession();
  media.resolvePreviewUrl = originalPreview;
  respond = options => {
    const path = options.url.split('/api/v1')[1].split('?')[0];
    const data = path === '/groups/g1' || path === '/groups/discover/g1' ? circle
      : { items: path === '/groups/search' || path === '/groups/discover' ? [circle] : [],
        total: path === '/groups/search' || path === '/groups/discover' ? 1 : 0, page: 1, pageSize: 20 };
    options.success({ statusCode: 200, header: {}, data: { code: 'OK', data } });
  };
});
const drain = async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve)); };

it('public APIs ignore expired credentials and never refresh or send Authorization', async () => {
  authStore.setSession('expired-secret', 'expired-refresh', { id: 'u1' }, '2000-01-01', '2000-01-01');
  await groupService.discover('', 1);
  await groupService.discoverDetail('g1');
  await checkinFeedService.publicListByGroup('g1', 'today');
  await completionLeaderboardService.publicList('g1', {
    scopeType: 'GROUP', scopeId: 'g1', metric: 'VALID_SUBMISSION_COUNT', periodType: 'ALL', page: 1, pageSize: 10,
  });
  assert.equal(calls.length, 4);
  for (const call of calls) {
    assert.ok(call.url.startsWith('https://yhdk.yihetiancheng.top/api/v1/groups/discover'));
    assert.equal(call.header.Authorization, undefined);
  }
  assert.equal(authStore.getState().accessToken, 'expired-secret');
});

it('anonymous 401 leaves the stored session intact', async () => {
  authStore.setSession('token', 'refresh', { id: 'u1' });
  respond = options => options.success({ statusCode: 401, header: {}, data: {} });
  await assert.rejects(request({ path: '/groups/discover', anonymous: true, showErrorToast: false }));
  assert.equal(authStore.getState().accessToken, 'token');
  assert.equal(calls.length, 1);
});

for (const signedIn of [false, true]) {
  it(`homepage, search, public detail and leaderboard load with signedIn=${signedIn}`, async () => {
    if (signedIn) authStore.setSession('valid', 'refresh', { id: 'u1' }, '2099-01-01', '2099-01-01');
    media.resolvePreviewUrl = () => { throw new Error('Supplied public cover must be used directly'); };
    const home = instance('circles');
    await home.loadRecommend();
    assert.equal(home.data.recommendItems[0].name, circle.name);
    assert.equal(home.data.recommendError, '');
    const search = instance('group-search');
    await search.fetch(1);
    assert.equal(search.data.items[0].coverUrl, circle.coverUrl);
    assert.equal(search.data.error, '');
    const detail = instance('group-detail');
    detail.data.id = 'g1';
    await detail.load();
    await drain();
    assert.equal(detail.data.group.name, circle.name);
    assert.equal(detail.data.coverUrl, circle.coverUrl);
    assert.equal(detail.data.feedError, '');
    assert.equal(detail.data.canViewMembers, false);
    assert.ok(calls.some(call => call.url.includes('/groups/discover/g1/checkins/today')));
    assert.ok(!calls.some(call => /\/members\?|\/me\/profile/.test(call.url)));
    const board = instance('completion-leaderboard');
    board.data.groupId = 'g1';
    await board.load();
    assert.equal(board.data.error, '');
    assert.equal(board.data.canView, true);
    assert.ok(calls.some(call => call.url.includes('/groups/discover/g1/completion-leaderboard')));
  });
}

it('member feed uses the authenticated endpoint without requesting a forbidden member list', async () => {
  authStore.setSession('valid', 'refresh', { id: 'u1' }, '2099-01-01', '2099-01-01');
  const detail = instance('group-detail');
  detail.data.id = 'g1';
  detail.data.group = { ...circle, myRole: 'MEMBER', showMemberList: false };
  await detail.loadFeed(true);
  assert.equal(detail.data.feedError, '');
  const call = calls.find(call => call.url.includes('/groups/g1/checkins/today'));
  assert.equal(call.header.Authorization, 'Bearer valid');
  assert.ok(!calls.some(call => call.url.includes('/members?')));
});

it('search text renders while an optional authenticated cover is still pending', async () => {
  authStore.setSession('valid', 'refresh', { id: 'u1' }, '2099-01-01', '2099-01-01');
  respond = options => options.success({ statusCode: 200, header: {}, data: { code: 'OK', data: {
    items: [{ ...circle, coverUrl: '', coverFileId: 'file1' }], total: 1, page: 1, pageSize: 20,
  } } });
  let finish;
  media.resolvePreviewUrl = () => new Promise(resolve => { finish = resolve; });
  const page = instance('group-search');
  await page.fetch(1);
  assert.equal(page.data.loading, false);
  assert.equal(page.data.items[0].name, circle.name);
  page.onHide();
  finish('wxfile://late');
  await drain();
  assert.equal(page.data.items[0].coverUrl, '');
});

it('guest homepage onShow sends no private mine, inbox or profile requests', async () => {
  const page = instance('circles');
  page.onShow();
  await drain();
  assert.equal(page.data.isAuthenticated, false);
  assert.equal(page.data.recommendItems.length, 1);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.includes('/groups/discover?'));
});

it('a failed public recommendation can be retried without logging in', async () => {
  const page = instance('circles');
  const normal = respond;
  respond = options => options.fail({ errMsg: 'request:fail timeout' });
  await page.loadRecommend();
  assert.equal(page.data.recommendLoading, false);
  assert.match(page.data.recommendError, /超时/);
  respond = normal;
  await page.loadRecommend();
  assert.equal(page.data.recommendError, '');
  assert.equal(page.data.recommendItems.length, 1);
});

it('a search response from an old session cannot populate the current session', async () => {
  let pending;
  respond = options => { pending = options; };
  const page = instance('group-search');
  const task = page.fetch(1);
  authStore.setSession('new-token', 'new-refresh', { id: 'new-user' });
  pending.success({ statusCode: 200, header: {}, data: { code: 'OK', data: { items: [circle], total: 1 } } });
  await task;
  assert.deepEqual(page.data.items, []);
});

it('detail ignores hidden responses and reloads when shown again', async () => {
  let pending;
  const normal = respond;
  respond = options => { pending = options; };
  const page = instance('group-detail');
  page.data.id = 'g1';
  const task = page.load();
  page.onHide();
  normal(pending);
  await task;
  assert.equal(page.data.group.id, undefined);
  respond = normal;
  page.onShow();
  await drain();
  assert.equal(page.data.group.name, circle.name);
  assert.equal(page.data.loading, false);
});

it('guest avatar file IDs cannot trigger protected file-access requests', async () => {
  assert.equal(await media.resolveUserAvatarSrc('a80fda62-41d2-4d3b-a48e-70dd7bbe5fd2'), '');
  assert.equal(calls.length, 0);
});

it('guest signed media URLs download without requesting protected file authorization', async () => {
  let download;
  wx.downloadFile = options => { download = options; options.success({ statusCode: 200, tempFilePath: 'wxfile://public-avatar' }); };
  const url = 'https://yhdk.yihetiancheng.top/api/v1/files/local/a80fda62-41d2-4d3b-a48e-70dd7bbe5fd2?token=signed';
  const source = await media.resolveRemoteMediaSrc(url);
  assert.equal(source, 'wxfile://public-avatar');
  assert.equal(download.url, url);
  assert.equal(download.header.Authorization, undefined);
  assert.equal(download.timeout, 10000);
  assert.equal(calls.length, 0);
  delete wx.downloadFile;
});
