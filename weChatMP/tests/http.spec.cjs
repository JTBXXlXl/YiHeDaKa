const { beforeEach, describe, it } = require('node:test');
const assert = require('node:assert/strict');

const storage = new Map();
const calls = {
  requests: [],
  toasts: [],
  relaunches: [],
};
let requestImplementation = () => {
  throw new Error('request implementation was not configured');
};

global.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  getStorageSync: (key) => storage.get(key) ?? '',
  setStorageSync: (key, value) => storage.set(key, value),
  removeStorageSync: (key) => storage.delete(key),
  request: (input) => {
    calls.requests.push(input);
    requestImplementation(input);
  },
  showToast: (input) => calls.toasts.push(input),
  reLaunch: (input) => {
    calls.relaunches.push(input);
    input.complete?.();
  },
  login: (input) => input.success({ code: 'fresh-code' }),
};

const presentation = require('../.test-build/utils/ui-overlay.js');
presentation.showToast = input => calls.toasts.push(input);
const { AppError, request } = require('../.test-build/services/http.js');
const { authStore } = require('../.test-build/stores/auth.js');
const { login, logout, logoutImmediately, restoreSession } = require('../.test-build/services/auth.js');
const { phoneService } = require('../.test-build/services/phone.js');
const { activityService, defaultRules } = require('../.test-build/services/activities.js');

describe('request', { concurrency: false }, () => {
  it('uploads a list HTTP failure through realtime diagnostics without its response body', async () => {
    const records = [];
    wx.getRealtimeLogManager = () => ({ addFilterMsg() {}, info: (...args) => records.push(args), error: (...args) => records.push(args) });
    requestImplementation = input => input.success({
      statusCode: 503, header: { 'x-request-id': 'req-review' }, data: 'private gateway body',
    });
    try {
      await assert.rejects(request({ path: '/groups/discover?page=1', showErrorToast: false }));
      const failure = records.find(([, record]) => record.phase === 'failure')[1];
      assert.equal(failure.statusCode, 503);
      assert.equal(failure.requestId, 'req-review');
      assert.ok(!JSON.stringify(records).includes('private gateway body'));
    } finally { delete wx.getRealtimeLogManager; }
  });

  beforeEach(() => {
    storage.clear();
    calls.requests.length = 0;
    calls.toasts.length = 0;
    calls.relaunches.length = 0;
    authStore.clearSession();
  });

  it('resolves successful envelopes and includes the access token', async () => {
    authStore.setSession('access-token', 'refresh-token', { id: 'u1', nickname: '用户' });
    requestImplementation = (input) => input.success({
      statusCode: 200,
      header: { 'x-request-id': 'req-1' },
      data: { code: 'OK', message: 'success', data: { value: 1 } },
    });

    const result = await request({ path: '/health' });

    assert.deepEqual(result, { value: 1 });
    assert.equal(calls.requests[0].header.Authorization, 'Bearer access-token');
  });

  it('updates a saved draft through the WeChat compatible POST route', async () => {
    authStore.setSession('access-token', '', { id: 'u1', status: 'ACTIVE' });
    requestImplementation = (input) => input.success({
      statusCode: 200, header: {},
      data: { code: 'OK', message: 'success', data: { id: 'draft-1', title: '已编辑' } },
    });
    const result = await activityService.update('draft-1', {
      title: '已编辑', timezone: 'Asia/Shanghai', startAt: '2026-11-14T09:00:00+08:00',
      rules: defaultRules('CHECKIN'),
    });
    assert.equal(result.title, '已编辑');
    assert.equal(calls.requests[0].method, 'POST');
    assert.match(calls.requests[0].url, /\/activities\/draft-1\/update$/);
    assert.equal(calls.requests[0].data.title, '已编辑');
  });

  it('clears the session and redirects when the API returns 401', async () => {
    authStore.setSession('access-token', '', { id: 'u1', status: 'ACTIVE' });
    requestImplementation = (input) => input.success({
      statusCode: 401,
      header: { 'x-request-id': 'req-401' },
      data: { code: 'SESSION_INVALID', message: '会话失效', requestId: 'req-401', data: null },
    });

    await assert.rejects(request({ path: '/private' }), (error) => {
      assert.equal(error.code, 'SESSION_INVALID');
      assert.equal(error.requestId, 'req-401');
      return true;
    });
    assert.equal(authStore.getState().isAuthenticated, false);
    assert.equal(calls.relaunches[0].url, '/pages/login/index');
  });

  it('shares one refresh request across concurrent expired requests', async () => {
    authStore.setSession('old-access', 'old-refresh', { id: 'u1', status: 'ACTIVE' }, '2000-01-01T00:00:00Z', '2999-01-01T00:00:00Z');
    requestImplementation = (input) => {
      if (input.url.endsWith('/auth/refresh')) {
        setImmediate(() => input.success({ statusCode: 200, header: {}, data: { code: 'OK', message: 'success', data: {
          accessToken: 'new-access', refreshToken: 'new-refresh', accessExpiresAt: '2999-01-01T00:00:00Z', refreshExpiresAt: '2999-01-01T00:00:00Z', user: { id: 'u1', status: 'ACTIVE' },
        } } }));
      } else {
        input.success({ statusCode: 200, header: {}, data: { code: 'OK', message: 'success', data: { ok: true } } });
      }
    };
    const results = await Promise.all([request({ path: '/one' }), request({ path: '/two' })]);
    assert.equal(results.length, 2);
    assert.equal(calls.requests.filter((item) => item.url.endsWith('/auth/refresh')).length, 1);
    assert.equal(calls.requests.filter((item) => item.url.endsWith('/one'))[0].header.Authorization, 'Bearer new-access');
  });

  it('keeps the session when a WeChat login code is rejected', async () => {
    requestImplementation = (input) => input.success({ statusCode: 401, header: {}, data: { code: 'WECHAT_CODE_INVALID', message: '凭证失效', requestId: 'req-code', data: null } });
    await assert.rejects(request({ path: '/auth/wechat-login', method: 'POST', skipAuthRefresh: true, showErrorToast: false }), (error) => error.code === 'WECHAT_CODE_INVALID');
    assert.equal(calls.relaunches.length, 0);
  });

  for (const code of ['NETWORK_ERROR', 'TIMEOUT', 'SERVICE_UNAVAILABLE']) {
    it(`preserves credentials when refresh fails with ${code}`, async () => {
      authStore.setSession('old-access', 'old-refresh', { id: 'u1', status: 'ACTIVE' }, '2000-01-01T00:00:00Z', '2999-01-01T00:00:00Z');
      requestImplementation = (input) => {
        if (code === 'SERVICE_UNAVAILABLE') input.success({ statusCode: 503, header: {}, data: { code, message: 'unavailable' } });
        else input.fail({ errMsg: code === 'TIMEOUT' ? 'request:fail timeout' : 'request:fail network' });
      };
      await assert.rejects(request({ path: '/private', showErrorToast: false }), (error) => error.code === code);
      assert.equal(authStore.getState().refreshToken, 'old-refresh');
      assert.equal(calls.relaunches.length, 0);
    });
  }

  it('keeps rotated credentials when the original request fails after refresh', async () => {
    authStore.setSession('old-access', 'old-refresh', { id: 'u1', status: 'ACTIVE' });
    let attempts = 0;
    requestImplementation = (input) => {
      if (input.url.endsWith('/auth/refresh')) {
        input.success({ statusCode: 200, header: {}, data: { code: 'OK', data: {
          accessToken: 'new-access', refreshToken: 'new-refresh', user: { id: 'u1', status: 'ACTIVE' },
          accessExpiresAt: '2999-01-01T00:00:00Z', refreshExpiresAt: '2999-01-01T00:00:00Z',
        } } });
      } else {
        attempts++;
        input.success({ statusCode: attempts === 1 ? 401 : 409, header: {}, data: {
          code: attempts === 1 ? 'SESSION_INVALID' : 'CONFLICT', message: 'failed',
        } });
      }
    };
    await assert.rejects(request({ path: '/private', showErrorToast: false }), (error) => error.code === 'CONFLICT');
    assert.equal(authStore.getState().refreshToken, 'new-refresh');
    assert.equal(calls.relaunches.length, 0);
  });

  it('retains the restored session on service unavailability', async () => {
    authStore.setSession('access', 'refresh', { id: 'u1', status: 'ACTIVE' });
    requestImplementation = (input) => input.success({ statusCode: 503, header: {}, data: { code: 'SERVICE_UNAVAILABLE' } });
    assert.equal((await restoreSession()).id, 'u1');
    assert.equal(authStore.getState().refreshToken, 'refresh');
  });

  it('refreshes an expired access token before revoking the session on logout', async () => {
    authStore.setSession('old-access', 'old-refresh', { id: 'u1', status: 'ACTIVE' }, '2000-01-01T00:00:00Z', '2999-01-01T00:00:00Z');
    requestImplementation = (input) => input.success({ statusCode: 200, header: {}, data: { code: 'OK', data:
      input.url.endsWith('/auth/refresh') ? {
        accessToken: 'new-access', refreshToken: 'new-refresh', user: { id: 'u1', status: 'ACTIVE' },
        accessExpiresAt: '2999-01-01T00:00:00Z', refreshExpiresAt: '2999-01-01T00:00:00Z',
      } : {} } });
    await logout();
    assert.ok(calls.requests[1].url.endsWith('/auth/logout'));
    assert.equal(calls.requests[1].header.Authorization, 'Bearer new-access');
    assert.equal(authStore.getState().isAuthenticated, false);
  });

  it('keeps credentials when logout cannot reach the server', async () => {
    authStore.setSession('access', 'refresh', { id: 'u1', status: 'ACTIVE' });
    requestImplementation = (input) => input.fail({ errMsg: 'request:fail timeout' });
    await assert.rejects(logout(), (error) => error.code === 'TIMEOUT');
    assert.equal(authStore.getState().refreshToken, 'refresh');
  });

  it('clears the local session before receiving the logout response', async () => {
    authStore.setSession('access', 'refresh', { id: 'u1', status: 'ACTIVE' });
    let pendingRequest;
    requestImplementation = (input) => { pendingRequest = input; };
    const response = logoutImmediately();
    assert.equal(authStore.getState().isAuthenticated, false);
    assert.equal(calls.requests[0].header.Authorization, 'Bearer access');
    pendingRequest.success({ statusCode: 200, header: {}, data: { code: 'OK', data: null } });
    await response;
  });

  it('clears credentials when refresh is definitively rejected', async () => {
    authStore.setSession('access', 'refresh', { id: 'u1', status: 'ACTIVE' }, '2000-01-01T00:00:00Z', '2999-01-01T00:00:00Z');
    requestImplementation = (input) => input.success({ statusCode: 401, header: {}, data: { code: 'SESSION_INVALID' } });
    await assert.rejects(request({ path: '/private' }), (error) => error.code === 'SESSION_INVALID');
    assert.equal(authStore.getState().isAuthenticated, false);
  });

  it('logs in with the approved path and stores the rotated token expiry', async () => {
    requestImplementation = (input) => input.success({ statusCode: 200, header: {}, data: { code: 'OK', message: 'success', data: {
      accessToken: 'new-access', refreshToken: 'new-refresh', accessExpiresAt: '2999-01-01T00:00:00Z', refreshExpiresAt: '2999-01-01T00:00:00Z', user: { id: 'u1', status: 'ACTIVE' },
    } } });
    await login();
    assert.ok(calls.requests[0].url.endsWith('/api/v1/auth/wechat-login'));
    assert.deepEqual(calls.requests[0].data, { code: 'fresh-code' });
    assert.equal(authStore.getState().accessExpiresAt, '2999-01-01T00:00:00Z');
  });

  it('uses one-time phone codes and exposes only masked binding data', async () => {
    authStore.setSession('access', 'refresh', { id: 'u1', status: 'ACTIVE' });
    requestImplementation = (input) => input.success({ statusCode: 200, header: {}, data: { code: 'OK', message: 'success', data: { bound: true, maskedPhone: '+86 138****8000' } } });
    const binding = await phoneService.replace('phone-code');
    assert.ok(calls.requests[0].url.endsWith('/api/v1/me/phone-bindings/replace'));
    assert.deepEqual(calls.requests[0].data, { code: 'phone-code' });
    assert.equal(binding.maskedPhone, '+86 138****8000');
    assert.equal(storage.has('phone-code'), false);
  });

  it('surfaces business errors with their request id', async () => {
    requestImplementation = (input) => input.success({
      statusCode: 200,
      header: {},
      data: {
        code: 'CONFLICT',
        message: '状态已变化',
        requestId: 'req-conflict',
        data: null,
      },
    });

    await assert.rejects(request({ path: '/operation' }), (error) => {
      assert.equal(error.code, 'CONFLICT');
      assert.equal(error.requestId, 'req-conflict');
      return true;
    });
    assert.equal(calls.toasts[0].title, '状态已变化');
  });

  it('preserves the stable error code and request id on non-2xx responses', async () => {
    requestImplementation = (input) => input.success({
      statusCode: 409,
      header: {},
      data: { code: 'STATE_CONFLICT', message: '状态已变化', requestId: 'req-409', data: null },
    });
    await assert.rejects(request({ path: '/operation', showErrorToast: false }), (error) => {
      assert.equal(error.code, 'STATE_CONFLICT');
      assert.equal(error.requestId, 'req-409');
      return true;
    });
    assert.equal(calls.toasts.length, 0);
  });

  for (const [errMsg, code, message] of [
    ['request:fail timeout', 'TIMEOUT', '请求超时，请稍后重试'],
    ['request:fail network error', 'NETWORK_ERROR', '网络连接异常，请检查网络'],
  ]) {
    it(`maps ${code} failures to a stable application error`, async () => {
      requestImplementation = (input) => input.fail({ errMsg });
      const originalConsoleError = console.error;
      console.error = () => undefined;
      try {
        await assert.rejects(
          request({ path: '/unstable', showErrorToast: false }),
          (error) => {
            assert.ok(error instanceof AppError);
            assert.equal(error.code, code);
            assert.equal(error.message, message);
            return true;
          },
        );
      } finally {
        console.error = originalConsoleError;
      }
      assert.equal(calls.toasts.length, 0);
    });
  }
});
