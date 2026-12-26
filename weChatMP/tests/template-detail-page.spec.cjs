const { it } = require('node:test');
const assert = require('node:assert/strict');
global.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }),
  getStorageSync: () => '', setStorageSync() {}, removeStorageSync() {},
  redirectTo: (options) => { global.redirect = options.url; },
};
let definition;
global.Page = (page) => { definition = page; };
const { templateService } = require('../.test-build/services/templates.js');
require('../.test-build/pages/template-detail/index.js');
function instance(days) {
  const page = { ...definition, pendingKey: 'template-page-test-12345678', data: {
    ...definition.data, id: 'template-1', template: { id: 'template-1' }, targetDaysText: days, title: '模板活动',
  } };
  page.setData = (patch) => Object.assign(page.data, patch);
  return page;
}
it('blocks empty, fractional and out-of-range template duration before making requests', async () => {
  let calls = 0;
  templateService.createActivity = async () => { calls++; };
  for (const value of ['', '0', '367', '1.5', 'abc']) {
    const page = instance(value);
    await page.useTemplate();
    assert.ok(page.data.error, value);
    assert.equal(page.data.busy, false);
  }
  assert.equal(calls, 0);
});
it('sends required days and preserves the idempotency key after a failed request', async () => {
  const page = instance('7');
  const calls = [];
  templateService.createActivity = async (...args) => {
    calls.push(args);
    if (calls.length === 1) throw new Error('offline');
    return { id: 'activity-1' };
  };
  await page.useTemplate();
  assert.equal(page.pendingKey, 'template-page-test-12345678');
  await page.useTemplate();
  assert.deepEqual(calls[0], ['template-1', { title: '模板活动', targetCheckinDays: 7 }, 'template-page-test-12345678']);
  assert.deepEqual(calls[0], calls[1]);
  assert.equal(page.pendingKey, '');
  assert.match(global.redirect, /id=activity-1/);
});
