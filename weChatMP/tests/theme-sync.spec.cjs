const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const storage = new Map();
const pending = [];
let loginCallback;
global.getCurrentPages = () => [];
global.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }),
  getStorageSync: key => storage.get(key) ?? '',
  setStorageSync: (key, value) => storage.set(key, value),
  removeStorageSync: key => storage.delete(key),
  request: input => pending.push(input),
  login: input => { loginCallback = input; },
};
const { authStore } = require('../.test-build/stores/auth.js');
const { saveTheme, PENDING_GUEST_THEME_KEY } = require('../.test-build/services/themes.js');
const { login, restoreSession } = require('../.test-build/services/auth.js');
const { getTheme, setTheme } = require('../.test-build/utils/theme.js');
const future = '2999-01-01T00:00:00Z';
function install(id, themeId = 'lavender') {
  authStore.setSession(`${id}-access`, `${id}-refresh`, { id, status: 'ACTIVE', themeId }, future, future);
}
function ok(input, data) { input.success({ statusCode: 200, header: {}, data: { code: 'OK', data } }); }
const tick = () => new Promise(resolve => setImmediate(resolve));
beforeEach(() => { authStore.clearSession(); storage.clear(); pending.length = 0; });

test('guest theme stays local without sending an authenticated write', async () => {
  assert.equal(await saveTheme('mint'), true);
  assert.equal(getTheme().id, 'mint'); assert.equal(pending.length, 0);
  assert.deepEqual(storage.get(PENDING_GUEST_THEME_KEY), { themeId: 'mint' });
});
test('signed-in choice changes locally only after the server confirms it', async () => {
  install('A'); setTheme('lavender');
  const result = saveTheme('rose');
  assert.equal(getTheme().id, 'lavender');
  assert.match(pending[0].url, /\/me\/theme$/);
  assert.equal(pending[0].method, 'PUT'); assert.deepEqual(pending[0].data, { themeId: 'rose' });
  ok(pending[0], { themeId: 'rose' });
  assert.equal(await result, true); assert.equal(getTheme().id, 'rose');
  assert.equal(authStore.getState().user.themeId, 'rose');
});
test('network failure retains the current palette and can be retried', async () => {
  install('A'); setTheme('mint');
  const result = assert.rejects(saveTheme('sky'));
  pending[0].fail({ errMsg: 'controlled network failure' });
  await result; assert.equal(getTheme().id, 'mint');
});
test('a late save from the old account cannot change the new account appearance', async () => {
  install('A'); setTheme('mint');
  const result = assert.rejects(saveTheme('rose'), error => error.code === 'SESSION_CHANGED');
  install('B', 'sky'); setTheme('sky');
  ok(pending[0], { themeId: 'rose' }); await result;
  assert.equal(getTheme().id, 'sky'); assert.equal(authStore.getState().user.themeId, 'sky');
});
test('without an explicit guest selection login restores the account theme', async () => {
  setTheme('mint'); const result = login(); loginCallback.success({ code: 'code' }); await tick();
  ok(pending[0], { accessToken: 'a', refreshToken: 'r', accessExpiresAt: future, refreshExpiresAt: future, user: { id: 'A', status: 'ACTIVE', themeId: 'iris' } });
  await result; assert.equal(getTheme().id, 'iris');
});

function finishLogin(themeId = 'iris', id = 'A') {
  ok(pending[0], { accessToken: 'a', refreshToken: 'r', accessExpiresAt: future, refreshExpiresAt: future, user: { id, status: 'ACTIVE', themeId } });
}
async function beginGuestLogin() {
  const result = login(); loginCallback.success({ code: 'code' }); await tick();
  return { result };
}

test('explicit guest selection remains visible and is transferred to the signed-in account', async () => {
  await saveTheme('peach-soda');
  const { result } = await beginGuestLogin(); finishLogin(); await tick();
  assert.equal(getTheme().id, 'peach-soda', 'no flash of the old account theme');
  assert.equal(authStore.getState().user.themeId, 'peach-soda');
  assert.equal(pending[1].method, 'PUT');assert.deepEqual(pending[1].data, { themeId: 'peach-soda' });
  ok(pending[1], { themeId: 'peach-soda' });
  assert.equal((await result).themeId, 'peach-soda');
  assert.equal(storage.has(PENDING_GUEST_THEME_KEY), false);
});

test('the latest guest choice wins, including a choice made while login is pending', async () => {
  await saveTheme('mint'); const { result } = await beginGuestLogin();
  await saveTheme('rose');finishLogin();await tick();
  assert.deepEqual(pending[1].data, { themeId: 'rose' });ok(pending[1], { themeId: 'rose' });
  await result;assert.equal(getTheme().id, 'rose');
});

test('theme sync failure does not fail login or revert the selected theme; startup retries for that account', async () => {
  await saveTheme('mint');const { result } = await beginGuestLogin();finishLogin();await tick();
  pending[1].fail({ errMsg:'controlled network failure' });
  assert.equal((await result).themeId,'mint');assert.equal(authStore.getState().isAuthenticated,true);
  assert.equal(getTheme().id,'mint');assert.deepEqual(storage.get(PENDING_GUEST_THEME_KEY),{themeId:'mint',userId:'A'});
  const restore=restoreSession();ok(pending[2], {id:'A',status:'ACTIVE',themeId:'iris'});await tick();
  assert.equal(getTheme().id,'mint');assert.deepEqual(pending[3].data,{themeId:'mint'});
  ok(pending[3],{themeId:'mint'});assert.equal((await restore).themeId,'mint');
  assert.equal(storage.has(PENDING_GUEST_THEME_KEY),false);
});

test('a failed transfer never changes another account theme', async () => {
  await saveTheme('mint');const { result }=await beginGuestLogin();finishLogin();await tick();
  pending[1].fail({errMsg:'controlled network failure'});await result;
  authStore.clearSession();pending.length=0;
  const next=await beginGuestLogin();finishLogin('sky','B');await next.result;
  assert.equal(getTheme().id,'sky');assert.equal(pending.length,1,'no theme write to account B');
});

test('a late guest transfer cannot apply after the session changes', async () => {
  await saveTheme('mint');const {result}=await beginGuestLogin();finishLogin();await tick();
  const rejected=assert.rejects(result,e=>e.code==='SESSION_CHANGED');
  install('B','sky');setTheme('sky');ok(pending[1],{themeId:'mint'});await rejected;
  assert.equal(getTheme().id,'sky');assert.equal(authStore.getState().user.id,'B');
});

test('a new signed-in selection supersedes a delayed guest transfer', async () => {
  await saveTheme('mint');const {result}=await beginGuestLogin();finishLogin();await tick();
  const newer=saveTheme('rose');ok(pending[2],{themeId:'rose'});await newer;
  ok(pending[1],{themeId:'mint'});await result;
  assert.equal(getTheme().id,'rose');assert.equal(authStore.getState().user.themeId,'rose');
  assert.equal(storage.has(PENDING_GUEST_THEME_KEY),false);
});

test('successful transfer is consumed and does not override a later login to another account', async () => {
  await saveTheme('mint');const {result}=await beginGuestLogin();finishLogin();await tick();
  ok(pending[1],{themeId:'mint'});await result;
  authStore.clearSession();pending.length=0;
  const next=await beginGuestLogin();finishLogin('sky','B');await next.result;
  assert.equal(getTheme().id,'sky');assert.equal(pending.length,1);
});

test('invalid pending data does not replace the account preference', async () => {
  storage.set(PENDING_GUEST_THEME_KEY,{themeId:'not-a-theme'});
  const {result}=await beginGuestLogin();finishLogin();await result;
  assert.equal(getTheme().id,'iris');assert.equal(pending.length,1);
});

test('failed guest persistence does not mark a choice or change the current theme', async () => {
  setTheme('lavender');const original=wx.setStorageSync;
  try {
    wx.setStorageSync=(key,value)=>{if(key===PENDING_GUEST_THEME_KEY)throw new Error('storage full');original(key,value)};
    assert.equal(await saveTheme('mint'),false);assert.equal(getTheme().id,'lavender');
    assert.equal(storage.has(PENDING_GUEST_THEME_KEY),false);
  } finally {wx.setStorageSync=original;}
});

test('failed local appearance write rolls the pending preference back to the last successful choice', async () => {
  await saveTheme('mint');const original=wx.setStorageSync;
  try {
    wx.setStorageSync=(key,value)=>{if(key==='easyhe_appearance_theme')throw new Error('storage full');original(key,value)};
    assert.equal(await saveTheme('rose'),false);assert.equal(getTheme().id,'mint');
    assert.deepEqual(storage.get(PENDING_GUEST_THEME_KEY),{themeId:'mint'});
  } finally {wx.setStorageSync=original;}
});

test('a canceled login preserves the pending guest choice for the next attempt', async () => {
  await saveTheme('mint');const result=login();const rejection=assert.rejects(result);
  loginCallback.fail({errMsg:'controlled cancellation'});await rejection;
  assert.equal(authStore.getState().isAuthenticated,false);assert.equal(getTheme().id,'mint');
  assert.deepEqual(storage.get(PENDING_GUEST_THEME_KEY),{themeId:'mint'});
});
test('startup applies cached account theme then updates from the server', async () => {
  install('A', 'rose'); setTheme('mint'); const result = restoreSession();
  assert.equal(getTheme().id, 'rose');
  ok(pending[0], { id: 'A', status: 'ACTIVE', themeId: 'sky' }); await result;
  assert.equal(getTheme().id, 'sky');
});
test('a delayed startup response cannot undo a newly saved choice', async () => {
  install('A'); const restore = restoreSession();
  const save = saveTheme('mint'); ok(pending[1], { themeId: 'mint' }); await save;
  ok(pending[0], { id: 'A', status: 'ACTIVE', themeId: 'lavender' });
  assert.equal((await restore).themeId, 'mint');
  assert.equal(getTheme().id, 'mint'); assert.equal(authStore.getState().user.themeId, 'mint');
});
test('unknown or missing server theme falls back to the project default', async () => {
  install('A'); setTheme('mint'); const result = restoreSession();
  ok(pending[0], { id: 'A', status: 'ACTIVE', themeId: 'unknown' }); await result;
  assert.equal(getTheme().id, 'lavender');
});
