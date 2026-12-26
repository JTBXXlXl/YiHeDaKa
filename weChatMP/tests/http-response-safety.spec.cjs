const { beforeEach, describe, it } = require('node:test');
const assert = require('node:assert/strict');

// Hold callbacks until after the Promise executor has returned, matching wx.request.
// Synchronously invoking success in a fake hides the original pending-Promise bug.
const requests = [];
const toasts = [];
const redirects = [];
const local = new Map();
let random = 0;
global.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  getStorageSync: (key) => local.get(key) ?? '',
  setStorageSync: (key, value) => local.set(key, value),
  removeStorageSync: (key) => local.delete(key),
  request: (input) => { requests.push(input); },
  showToast: (input) => { toasts.push(input); },
  reLaunch: (input) => { redirects.push(input); input.complete?.(); },
  getRandomValues: (input) => input.success({ randomValues: new Uint8Array(input.length).fill(++random).buffer }),
};
const presentation = require('../.test-build/utils/ui-overlay.js');
presentation.showToast = input => { toasts.push(input); };
const { request, revokeSessionWithoutRefresh, AppError, getLastFailedRequestId } = require('../.test-build/services/http.js');
const { authStore } = require('../.test-build/stores/auth.js');
const { logger } = require('../.test-build/utils/logger.js');
const { runPendingOperation, hasPendingOperation } = require('../.test-build/utils/pending-operation.js');
const future = '2999-01-01T00:00:00Z';
const originalRequest = wx.request;
const originalToast = presentation.showToast;
const logs = [];
const recordLog = (...args) => { logs.push(args); };
const tick = () => new Promise((resolve) => setImmediate(resolve));
function install(id = 'A', expired = false) {
  authStore.setSession(`access-${id}`, `refresh-${id}`, { id, status: 'ACTIVE' }, expired ? '2000-01-01T00:00:00Z' : future, future);
}
function outcome(promise) {
  return promise.then(value => ({ type: 'resolved', value }), error => ({ type: 'rejected', error }));
}
async function bounded(promise) {
  let timer;
  try {
    return await Promise.race([promise, new Promise(resolve => { timer = setTimeout(() => resolve({ type: 'pending' }), 100); })]);
  } finally { clearTimeout(timer); }
}
function deliver(input, body, statusCode = 200, header = {}) {
  // The callback itself must not throw out into the SDK/event loop.
  assert.doesNotThrow(() => input.success({ statusCode, data: body, header }));
}

describe('P0-05 asynchronous response safety', { concurrency: false }, () => {
  beforeEach(() => {
    authStore.clearSession(); local.clear();
    requests.length = 0; toasts.length = 0; redirects.length = 0; logs.length = 0;
    wx.request = originalRequest; presentation.showToast = originalToast;
    logger.debug = recordLog; logger.error = recordLog;
  });

  const malformed = [
    ['null', null], ['undefined', undefined], ['empty text', ''], ['whitespace', '   '],
    ['HTML', '<html>upstream unavailable</html>'], ['truncated JSON', '{"code":"OK",'],
    ['JSON null', 'null'], ['JSON primitive', '17'], ['JSON string', '"unavailable"'],
    ['array', []], ['number', 12], ['boolean', false], ['binary', new ArrayBuffer(2)],
    ['empty object', {}], ['missing code', { data: {} }], ['null code', { code: null, data: {} }],
    ['object code', { code: { token: 'must-not-log' }, data: {} }],
    ['boolean code', { code: false, data: {} }], ['empty code', { code: '', data: {} }],
    ['blank code', { code: '  ', data: {} }], ['NaN code', { code: NaN, data: {} }],
    ['missing data', { code: 'OK' }], ['undefined data', { code: 'OK', data: undefined }],
    ['invalid message', { code: 'OK', message: { internal: 'secret' }, data: {} }],
    ['inherited code', Object.assign(Object.create({ code: 'OK' }), { data: {} })],
  ];
  for (const [name, body] of malformed) {
    it(`rejects ${name} as INVALID_RESPONSE without leaving a caller waiting`, async () => {
      const result = outcome(request({ path: '/malformed', showErrorToast: false }));
      deliver(requests[0], body);
      const settled = await bounded(result);
      assert.equal(settled.type, 'rejected');
      assert.ok(settled.error instanceof AppError);
      assert.equal(settled.error.code, 'INVALID_RESPONSE');
      assert.equal(toasts.length, 0);
      assert.equal(requests.length, 1);
    });
  }

  for (const code of ['OK', 0, '0']) {
    for (const data of [null, false, 0, '', [], { id: 'one' }]) {
      it(`accepts success code ${JSON.stringify(code)} with explicit data ${JSON.stringify(data)}`, async () => {
        const result = outcome(request({ path: '/valid' }));
        deliver(requests[0], { code, data });
        assert.deepEqual(await bounded(result), { type: 'resolved', value: data });
      });
    }
  }

  it('parses a JSON object string, and preserves requestId and structured business errors', async () => {
    const result = outcome(request({ path: '/business', showErrorToast: false }));
    deliver(requests[0], JSON.stringify({ code: 'CONFLICT', message: '状态已变化', requestId: 'req-body', details: { draftId: 'draft-1' } }));
    const settled = await bounded(result);
    assert.equal(settled.type, 'rejected');
    assert.equal(settled.error.code, 'CONFLICT');
    assert.equal(settled.error.message, '状态已变化');
    assert.equal(settled.error.requestId, 'req-body');
    assert.deepEqual(settled.error.details, { draftId: 'draft-1' });
  });

  it('accepts a valid JSON success string', async () => {
    const result = outcome(request({ path: '/valid-json' }));
    deliver(requests[0], '{"code":"OK","data":{"id":"one"}}');
    assert.deepEqual(await bounded(result), { type: 'resolved', value: { id: 'one' } });
  });

  for (const header of [undefined, null, 'not-an-object', { 'X-Request-ID': 'req-header' }]) {
    it(`handles absent or unusual response headers (${JSON.stringify(header)})`, async () => {
      const result = outcome(request({ path: '/headers', showErrorToast: false }));
      assert.doesNotThrow(() => requests[0].success({ statusCode: 200, data: null, header }));
      const settled = await bounded(result);
      assert.equal(settled.type, 'rejected');
      assert.equal(settled.error.code, 'INVALID_RESPONSE');
      if (header && typeof header === 'object') {
        assert.equal(settled.error.requestId, 'req-header');
        assert.equal(getLastFailedRequestId(), 'req-header');
      }
    });
  }

  it('rejects empty 204 responses rather than reporting undefined success', async () => {
    const result = outcome(request({ path: '/empty' }));
    deliver(requests[0], '', 204);
    const settled = await bounded(result);
    assert.equal(settled.type, 'rejected');
    assert.equal(settled.error.code, 'INVALID_RESPONSE');
    assert.equal(toasts.length, 1);
  });

  for (const response of [null, {}, { statusCode: NaN, data: { code: 'OK', data: 1 } }, { statusCode: '200', data: { code: 'OK', data: 1 } }]) {
    it(`rejects a malformed SDK response (${JSON.stringify(response)})`, async () => {
      const result = outcome(request({ path: '/sdk-response', showErrorToast: false }));
      assert.doesNotThrow(() => requests[0].success(response));
      const settled = await bounded(result);
      assert.equal(settled.type, 'rejected');
      assert.equal(settled.error.code, 'INVALID_RESPONSE');
    });
  }

  it('catches parsing/accessor exceptions without exposing exception text or response bodies', async () => {
    const result = outcome(request({ path: '/throwing-response' }));
    const body = { get code() { throw new Error('private-user-text'); }, data: {} };
    deliver(requests[0], body, 200, { 'x-request-id': 'req-parse' });
    const settled = await bounded(result);
    assert.equal(settled.type, 'rejected');
    assert.equal(settled.error.code, 'INVALID_RESPONSE');
    assert.equal(settled.error.requestId, 'req-parse');
    assert.equal(JSON.stringify({ logs, toasts, message: settled.error.message }).includes('private-user-text'), false);
  });

  for (const status of [400, 429, 503]) {
    it(`preserves HTTP ${status} for a non-JSON gateway error with a safe fallback message`, async () => {
      const result = outcome(request({ path: '/gateway' }));
      deliver(requests[0], '<html>private upstream stack</html>', status, { 'x-request-id': 'req-gateway' });
      const settled = await bounded(result);
      assert.equal(settled.type, 'rejected');
      assert.equal(settled.error.code, status);
      assert.equal(settled.error.requestId, 'req-gateway');
      assert.equal(JSON.stringify({ logs, toasts }).includes('private upstream stack'), false);
    });
  }

  it('preserves structured non-2xx business codes and details', async () => {
    const result = outcome(request({ path: '/conflict', showErrorToast: false }));
    deliver(requests[0], { code: 'STATE_CONFLICT', message: '状态冲突', details: { draftSaved: true } }, 409);
    const settled = await bounded(result);
    assert.equal(settled.error.code, 'STATE_CONFLICT');
    assert.deepEqual(settled.error.details, { draftSaved: true });
  });

  it('still performs one refresh after a raw 401 and retries the original request', async () => {
    install();
    const result = outcome(request({ path: '/private', showErrorToast: false }));
    deliver(requests[0], null, 401, undefined);
    await tick();
    assert.equal(requests.length, 2);
    assert.match(requests[1].url, /auth\/refresh$/);
    deliver(requests[1], { code: 'OK', data: { accessToken: 'new-access', refreshToken: 'new-refresh', accessExpiresAt: future, refreshExpiresAt: future, user: { id: 'A', status: 'ACTIVE' } } });
    await tick();
    deliver(requests[2], { code: 'OK', data: { recovered: true } });
    assert.deepEqual(await bounded(result), { type: 'resolved', value: { recovered: true } });
    assert.equal(authStore.getState().accessToken, 'new-access');
    assert.equal(redirects.length, 0);
  });

  it('keeps credentials when a refresh response is malformed, and releases the refresh flight', async () => {
    install('A', true);
    const first = outcome(request({ path: '/one' }));
    const second = outcome(request({ path: '/two' }));
    assert.equal(requests.length, 1);
    deliver(requests[0], null);
    for (const result of await Promise.all([bounded(first), bounded(second)])) {
      assert.equal(result.type, 'rejected'); assert.equal(result.error.code, 'INVALID_RESPONSE');
    }
    assert.equal(authStore.getState().refreshToken, 'refresh-A');
    assert.equal(redirects.length, 0);
    const third = outcome(request({ path: '/three' }));
    assert.equal(requests.length, 2);
    deliver(requests[1], { code: 'SERVICE_UNAVAILABLE' }, 503);
    assert.equal((await bounded(third)).type, 'rejected');
  });

  it('drops a malformed response from an old identity before parsing or showing errors', async () => {
    install('A');
    const result = outcome(request({ path: '/old' }));
    install('B');
    deliver(requests[0], null);
    const settled = await bounded(result);
    assert.equal(settled.type, 'rejected');
    assert.equal(settled.error.code, 'SESSION_CHANGED');
    assert.equal(authStore.getState().user.id, 'B');
    assert.equal(logs.length, 1); // request metadata only, no old response logging
    assert.equal(toasts.length, 0);
    assert.equal(redirects.length, 0);
  });

  it('rejects malformed logout revocation responses after local identity changes', async () => {
    const result = outcome(revokeSessionWithoutRefresh('captured-access'));
    install('B');
    deliver(requests[0], null);
    const settled = await bounded(result);
    assert.equal(settled.type, 'rejected');
    assert.equal(settled.error.code, 'INVALID_RESPONSE');
    assert.equal(authStore.getState().user.id, 'B');
    assert.equal(toasts.length, 0);
  });

  for (const failure of [undefined, null, {}, { errMsg: null }, { errMsg: 12 }]) {
    it(`handles a malformed fail callback (${JSON.stringify(failure)})`, async () => {
      const result = outcome(request({ path: '/sdk-failure', showErrorToast: false }));
      assert.doesNotThrow(() => requests[0].fail(failure));
      const settled = await bounded(result);
      assert.equal(settled.type, 'rejected');
      assert.equal(settled.error.code, 'NETWORK_ERROR');
    });
  }

  it('settles errors even when toast and logging APIs throw', async () => {
    presentation.showToast = () => { throw new Error('toast unavailable'); };
    logger.error = () => { throw new Error('logger unavailable'); };
    const result = outcome(request({ path: '/observer-error' }));
    deliver(requests[0], { code: 'CONFLICT', message: '状态冲突' }, 409);
    const settled = await bounded(result);
    assert.equal(settled.type, 'rejected');
    assert.equal(settled.error.code, 'CONFLICT');
  });

  it('does not fail a valid response when debug logging throws', async () => {
    const result = outcome(request({ path: '/debug-observer' }));
    logger.debug = () => { throw new Error('logger unavailable'); };
    deliver(requests[0], { code: 'OK', data: 1 });
    assert.deepEqual(await bounded(result), { type: 'resolved', value: 1 });
  });

  it('ignores duplicate callbacks and runs caller cleanup only once', async () => {
    let cleanups = 0;
    const result = outcome(request({ path: '/duplicate' }).finally(() => { cleanups++; }));
    deliver(requests[0], { code: 'OK', data: 'done' });
    assert.doesNotThrow(() => requests[0].fail({ errMsg: 'timeout' }));
    deliver(requests[0], null);
    assert.deepEqual(await bounded(result), { type: 'resolved', value: 'done' });
    assert.equal(cleanups, 1); assert.equal(toasts.length, 0);
  });

  it('rejects completion without a success/fail result so callers can clear loading', async () => {
    let loading = true;
    const result = outcome(request({ path: '/incomplete', showErrorToast: false }).finally(() => { loading = false; }));
    assert.doesNotThrow(() => requests[0].complete({}));
    const settled = await bounded(result);
    assert.equal(settled.type, 'rejected'); assert.equal(loading, false);
    assert.equal(settled.error.code, 'INVALID_RESPONSE');
  });

  it('retains the original P0-04 intent after a malformed write response', async () => {
    const execute = (snapshot, key) => request({ path: '/write', method: 'POST', data: snapshot, header: { 'Idempotency-Key': key }, showErrorToast: false });
    const first = outcome(runPendingOperation('http-intent', 'write', { content: 'original' }, execute));
    await tick();
    deliver(requests[0], null);
    const rejected = await bounded(first);
    assert.equal(rejected.type, 'rejected'); assert.equal(rejected.error.code, 'INVALID_RESPONSE');
    assert.equal(hasPendingOperation('http-intent'), true);
    const second = outcome(runPendingOperation('http-intent', 'write', { content: 'original' }, execute));
    await tick();
    assert.equal(requests[1].header['Idempotency-Key'], requests[0].header['Idempotency-Key']);
    assert.deepEqual(requests[1].data, requests[0].data);
    deliver(requests[1], { code: 'OK', data: { id: 'saved' } });
    assert.equal((await bounded(second)).type, 'resolved');
    assert.equal(hasPendingOperation('http-intent'), false);
  });
  it('normalizes a synchronous SDK startup failure without leaving loading set', async () => {
    wx.request = () => { throw new Error('SDK unavailable: private detail'); };
    let loading = true;
    const result = await bounded(outcome(request({ path: '/startup', showErrorToast: false }).finally(() => { loading = false; })));
    assert.equal(result.type, 'rejected');
    assert.equal(result.error.code, 'NETWORK_ERROR');
    assert.equal(loading, false);
    assert.equal(JSON.stringify(logs).includes('private detail'), false);
  });

  it('still sends and resolves requests when request logging fails', async () => {
    logger.debug = () => { throw new Error('logger unavailable'); };
    const result = outcome(request({ path: '/request-observer' }));
    assert.equal(requests.length, 1);
    deliver(requests[0], { code: 'OK', data: true });
    assert.deepEqual(await bounded(result), { type: 'resolved', value: true });
  });

  it('ignores a late 401 after an invalid response has already ended the request', async () => {
    install();
    const result = outcome(request({ path: '/duplicate-failure', showErrorToast: false }));
    deliver(requests[0], null);
    deliver(requests[0], { code: 'SESSION_INVALID' }, 401);
    assert.equal((await bounded(result)).error.code, 'INVALID_RESPONSE');
    assert.equal(authStore.getState().accessToken, 'access-A');
    assert.equal(requests.length, 1);
    assert.equal(redirects.length, 0);
  });

  it('accepts success without response headers and ignores wrongly typed requestId metadata', async () => {
    const result = outcome(request({ path: '/headers-optional' }));
    assert.doesNotThrow(() => requests[0].success({ statusCode: 200, data: { code: 'OK', data: null, requestId: { private: 'not-a-string' } } }));
    assert.deepEqual(await bounded(result), { type: 'resolved', value: null });
    assert.equal(JSON.stringify(logs).includes('not-a-string'), false);
  });

});
