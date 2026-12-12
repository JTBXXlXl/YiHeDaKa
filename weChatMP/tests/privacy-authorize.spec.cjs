const { it } = require('node:test');
const assert = require('node:assert/strict');
const { requirePrivacyAuthorize } = require('../.test-build/utils/privacy-authorize.js');

it('waits for platform authorization and never registers a custom listener', async () => {
  let callbacks;
  global.wx = {
    onNeedPrivacyAuthorization: () => assert.fail('must use official popup'),
    requirePrivacyAuthorize: (options) => { callbacks = options; },
  };
  let settled = false;
  const pending = requirePrivacyAuthorize().then((result) => { settled = true; return result; });
  await Promise.resolve();
  assert.equal(settled, false);
  callbacks.success();
  assert.equal(await pending, true);
});

it('fails closed on rejection, unsupported APIs, and synchronous errors', async () => {
  global.wx = { requirePrivacyAuthorize: (options) => options.fail() };
  assert.equal(await requirePrivacyAuthorize(), false);
  global.wx = { showToast: () => {} };
  assert.equal(await requirePrivacyAuthorize(), false);
  global.wx = { requirePrivacyAuthorize: () => { throw new Error('platform error'); } };
  assert.equal(await requirePrivacyAuthorize(), false);
});
