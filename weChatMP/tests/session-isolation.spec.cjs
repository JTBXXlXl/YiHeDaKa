const { beforeEach, describe, it } = require('node:test');
const assert = require('node:assert/strict');

// All requests are held in memory. No API, WeChat service or business data is used.
const storage = new Map();
const pending = [];
const toasts = [];
const relaunches = [];
let loginCallback;
global.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }),
  getStorageSync: (key) => storage.get(key) ?? '',
  setStorageSync: (key, value) => storage.set(key, value),
  removeStorageSync: (key) => storage.delete(key),
  request: (input) => { pending.push(input); },
  showToast: (input) => toasts.push(input),
  reLaunch: (input) => { relaunches.push(input); input.complete?.(); },
  login: (input) => { loginCallback = input; },
};

const { authStore } = require('../.test-build/stores/auth.js');
const { request } = require('../.test-build/services/http.js');
const { login, logout, logoutImmediately, restoreSession } = require('../.test-build/services/auth.js');
const { userProfileService } = require('../.test-build/services/user-profile.js');
const future = '2999-01-01T00:00:00Z';
const expired = '2000-01-01T00:00:00Z';
function session(id, suffix = '', isExpired = false) {
  return {
    user: { id, status: 'ACTIVE', nickname: id },
    accessToken: `${id}-access${suffix}`, refreshToken: `${id}-refresh${suffix}`,
    accessExpiresAt: isExpired ? expired : future, refreshExpiresAt: future,
  };
}
function install(value) {
  authStore.setSession(value.accessToken, value.refreshToken, value.user, value.accessExpiresAt, value.refreshExpiresAt);
}
function ok(input, data) {
  input.success({ statusCode: 200, header: {}, data: { code: 'OK', data } });
}
function denied(input, code = 'SESSION_INVALID', statusCode = 401) {
  input.success({ statusCode, header: {}, data: { code, message: 'controlled error' } });
}
const changed = (promise) => assert.rejects(promise, (error) => error.code === 'SESSION_CHANGED');
const tick = () => new Promise((resolve) => setImmediate(resolve));

describe('session isolation across delayed requests', { concurrency: false }, () => {
  beforeEach(() => {
    authStore.clearSession();
    storage.clear(); pending.length = 0; toasts.length = 0; relaunches.length = 0;
    loginCallback = undefined;
  });

  it('does not resurrect a logged-out session when its refresh succeeds late', async () => {
    install(session('A', '', true));
    const result = changed(request({ path: '/private' }));
    assert.match(pending[0].url, /auth\/refresh$/);
    authStore.clearSession();
    ok(pending[0], session('A', '-rotated'));
    await result;
    assert.equal(authStore.getState().isAuthenticated, false);
    assert.equal(pending.length, 1);
    assert.equal(storage.get('easyhe_access_token'), undefined);
    assert.equal(relaunches.length, 0);
  });

  for (const resultKind of ['success', '401', '503', 'network']) {
    it(`isolates A's late refresh ${resultKind} from B`, async () => {
      install(session('A', '', true));
      const result = changed(request({ path: '/private' }));
      const refresh = pending[0];
      install(session('B'));
      if (resultKind === 'success') ok(refresh, session('A', '-rotated'));
      else if (resultKind === 'network') refresh.fail({ errMsg: 'request:fail timeout' });
      else denied(refresh, resultKind === '503' ? 'SERVICE_UNAVAILABLE' : 'SESSION_INVALID', Number(resultKind));
      await result;
      assert.equal(authStore.getState().user.id, 'B');
      assert.equal(storage.get('easyhe_access_token'), 'B-access');
      assert.equal(pending.length, 1);
      assert.equal(relaunches.length, 0);
      assert.equal(toasts.length, 0);
    });
  }

  for (const resultKind of ['success', '401', 'business error', 'network']) {
    it(`rejects a stale business ${resultKind} without retrying or notifying B`, async () => {
      install(session('A'));
      const result = changed(request({ path: '/private', method: 'POST', data: { value: 'A' } }));
      const original = pending[0];
      install(session('B'));
      if (resultKind === 'success') ok(original, { privateValue: 'A' });
      else if (resultKind === 'network') original.fail({ errMsg: 'request:fail network' });
      else denied(original, resultKind === '401' ? 'SESSION_INVALID' : 'CONFLICT', resultKind === '401' ? 401 : 409);
      await result;
      assert.equal(pending.length, 1);
      assert.equal(authStore.getState().user.id, 'B');
      assert.equal(relaunches.length, 0);
      assert.equal(toasts.length, 0);
    });
  }

  it('lets B refresh independently and keeps B single-flight when A finishes', async () => {
    install(session('A', '', true));
    const a = changed(request({ path: '/A' }));
    const aRefresh = pending[0];
    install(session('B', '', true));
    const b1 = request({ path: '/B1' });
    const bRefresh = pending[1];
    ok(aRefresh, session('A', '-rotated'));
    await a;
    const b2 = request({ path: '/B2' });
    assert.equal(pending.length, 2, 'A completion must not clear B refresh flight');
    ok(bRefresh, session('B', '-rotated'));
    await tick();
    assert.equal(pending.length, 4);
    for (const item of pending.slice(2)) {
      assert.equal(item.header.Authorization, 'Bearer B-access-rotated');
      ok(item, { ok: true });
    }
    await Promise.all([b1, b2]);
    assert.equal(authStore.getState().user.id, 'B');
  });

  it('uses already rotated credentials for a late old-token 401 and preserves the write key', async () => {
    install(session('A'));
    const body = { title: 'one operation' };
    const one = request({ path: '/one', method: 'POST', data: body, header: { 'Idempotency-Key': 'stable-operation' } });
    const two = request({ path: '/two' });
    denied(pending[1]);
    await tick();
    ok(pending[2], session('A', '-rotated'));
    await tick();
    ok(pending[3], { two: true });
    await two;
    denied(pending[0]);
    await tick();
    assert.equal(pending.filter((item) => item.url.endsWith('/auth/refresh')).length, 1);
    assert.equal(pending[4].header.Authorization, 'Bearer A-access-rotated');
    assert.equal(pending[4].header['Idempotency-Key'], 'stable-operation');
    assert.deepEqual(pending[4].data, body);
    ok(pending[4], { one: true });
    assert.deepEqual(await one, { one: true });
  });

  it('invalidates old work even when the same user explicitly logs in again', async () => {
    install(session('A', '', true));
    const result = changed(request({ path: '/old' }));
    install(session('A', '-new-login'));
    ok(pending[0], session('A', '-old-refresh'));
    await result;
    assert.equal(authStore.getState().accessToken, 'A-access-new-login');
  });

  it('does not invalidate pending work when unchanged storage is restored or profile metadata changes', async () => {
    install(session('A'));
    const version = authStore.getSessionVersion();
    const result = request({ path: '/pending' });
    authStore.restore();
    assert.equal(authStore.getSessionVersion(), version);
    assert.equal(authStore.updateUser(version, { ...session('A').user, nickname: 'updated' }), true);
    ok(pending[0], { value: 1 });
    assert.deepEqual(await result, { value: 1 });
  });

  it('invalidates pending work when restored credentials belong to another session', async () => {
    install(session('A'));
    const result = changed(request({ path: '/pending' }));
    storage.set('easyhe_access_token', 'B-access');
    storage.set('easyhe_refresh_token', 'B-refresh');
    storage.set('easyhe_user', session('B').user);
    authStore.restore();
    ok(pending[0], { privateValue: 'A' });
    await result;
    assert.equal(authStore.getState().user.id, 'B');
  });

  it('does not send a delayed wx.login code after the session boundary changed', async () => {
    const result = changed(login());
    install(session('B'));
    loginCallback.success({ code: 'old-code' });
    await result;
    assert.equal(pending.length, 0);
    assert.equal(authStore.getState().user.id, 'B');
  });

  it('does not apply a delayed login HTTP result over a newer login', async () => {
    const result = changed(login());
    loginCallback.success({ code: 'old-code' });
    await tick();
    install(session('B'));
    ok(pending[0], session('A'));
    await result;
    assert.equal(authStore.getState().user.id, 'B');
  });

  it('does not clear B or return B as the result of A session restoration', async () => {
    install(session('A'));
    const result = restoreSession();
    install(session('B'));
    denied(pending[0]);
    assert.equal(await result, null);
    assert.equal(authStore.getState().user.id, 'B');
    assert.equal(relaunches.length, 0);
  });

  it('does not clear B when A logout completes late', async () => {
    install(session('A'));
    const result = changed(logout());
    install(session('B'));
    ok(pending[0], null);
    await result;
    assert.equal(authStore.getState().user.id, 'B');
  });

  it('preserves immediate logout errors without clearing a subsequent login', async () => {
    install(session('A'));
    const result = assert.rejects(logoutImmediately(), (error) => error.code === 'SESSION_INVALID');
    assert.equal(pending[0].header.Authorization, 'Bearer A-access');
    assert.equal(authStore.getState().isAuthenticated, false);
    install(session('B'));
    denied(pending[0]);
    await result;
    assert.equal(authStore.getState().user.id, 'B');
    assert.equal(relaunches.length, 0);
  });

  it('revokes only A on immediate logout and accepts its late acknowledgement after B logs in', async () => {
    install(session('A'));
    const result = logoutImmediately();
    install(session('B'));
    assert.equal(pending[0].header.Authorization, 'Bearer A-access');
    ok(pending[0], null);
    await result;
    assert.equal(authStore.getState().user.id, 'B');
    assert.equal(pending.length, 1);
    assert.equal(relaunches.length, 0);
  });

  it('rejects an identity mismatch in a refresh response instead of adopting it', async () => {
    install(session('A', '', true));
    const result = assert.rejects(request({ path: '/private' }), (error) => error.code === 'SESSION_INVALID');
    ok(pending[0], session('B'));
    await result;
    assert.equal(authStore.getState().isAuthenticated, false);
    assert.equal(pending.length, 1);
    assert.equal(relaunches.length, 1);
  });

  it('accepts concurrent results within the same session after token rotation', async () => {
    install(session('A'));
    const one = request({ path: '/one' });
    const two = request({ path: '/two' });
    denied(pending[1]);
    await tick();
    ok(pending[2], session('A', '-rotated'));
    await tick();
    ok(pending[0], { oldTokenResult: true });
    ok(pending[3], { retryResult: true });
    await Promise.all([one, two]);
    assert.equal(authStore.getState().accessToken, 'A-access-rotated');
  });

  it('checks the boundary again after a success callback but before resolving the caller', async () => {
    install(session('A'));
    const result = changed(request({ path: '/private' }));
    ok(pending[0], { privateValue: 'A' });
    install(session('B'));
    await result;
  });

  it('guards profile application across the microtask between request and service completion', async () => {
    install(session('A'));
    const result = changed(userProfileService.get());
    ok(pending[0], { id: 'A', status: 'ACTIVE', nickname: 'old profile', avatarUrl: null, bio: null });
    queueMicrotask(() => install(session('B')));
    await result;
    assert.equal(authStore.getState().user.id, 'B');
  });
});
