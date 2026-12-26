const { it } = require('node:test');
const assert = require('node:assert/strict');
global.wx = { getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }), getStorageSync: () => '', setStorageSync() {}, removeStorageSync() {} };
let definition;
global.Page = value => { definition = value; };
require('../.test-build/pages/plan-detail/index.js');
function open(status) {
 let url;
 wx.navigateTo = input => { url = input.url; };
 const p = { ...definition, data: { ...definition.data, tasks: [{ id: 'a/1', status }] } };
 p.openTask({ currentTarget: { dataset: { id: 'a/1' } } });
 return url;
}
it('plan drafts open the saved activity editor with the activity ID', () => {
 assert.equal(open('DRAFT'), '/feature-pages/activity-create/index?id=a%2F1');
});
it('published and ended activities still open their detail page', () => {
 for (const status of ['PUBLISHED','ENDED']) assert.equal(open(status), '/feature-pages/activity-detail/index?id=a%2F1');
});
it('all three entry points work when the navigation stack is full', () => {
 global.getCurrentPages = () => Array(10).fill({});
 const urls = [];
 wx.redirectTo = input => urls.push(input.url);
 wx.navigateTo = () => { throw new Error('must not push onto a full stack'); };
 const p = { ...definition, data: { ...definition.data, id: 'p1', canManage: true, plan: { groupId: 'g1' }, tasks: [{ id: 'draft', status: 'DRAFT' }, { id: 'ended', status: 'ENDED' }] } };
 p.setData = patch => Object.assign(p.data, patch);
 p.createTaskInPlan();
 for (const id of ['draft','ended']) p.openTask({ currentTarget: { dataset: { id } } });
 assert.deepEqual(urls, [
  '/feature-pages/activity-create/index?groupId=g1&planId=p1',
  '/feature-pages/activity-create/index?id=draft',
  '/feature-pages/activity-detail/index?id=ended',
 ]);
 delete global.getCurrentPages;
});
it('retries a native stack limit failure using replacement navigation', () => {
 let redirected;
 wx.navigateTo = input => input.fail({ errMsg: 'navigateTo:fail webview count limit exceed' });
 wx.redirectTo = input => { redirected = input.url; };
 const p = { ...definition };
 p.openActivityPage('/feature-pages/activity-detail/index?id=a1');
 assert.equal(redirected, '/feature-pages/activity-detail/index?id=a1');
});
