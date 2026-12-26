const { beforeEach, afterEach, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const local = new Map();
const requests = [];
const toasts = [];
let random = 0;
const clone = value => value === undefined ? undefined : structuredClone(value);
global.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }),
  getStorageSync: key => clone(local.get(key) ?? ''),
  setStorageSync: (key, value) => { local.set(key, clone(value)); },
  removeStorageSync: key => { local.delete(key); },
  getStorageInfoSync: () => ({ keys: [...local.keys()] }),
  clearStorageSync: () => { throw new Error('Must not erase unrelated storage'); },
  request: input => { requests.push(input); },
  showToast: input => toasts.push(input),
  getRandomValues: input => input.success({ randomValues: new Uint8Array(input.length).fill(++random).buffer }),
  reLaunch: input => input.complete?.(), disableAlertBeforeUnload() {},
};
const removeStorage = wx.removeStorageSync;
const getInfo = wx.getStorageInfoSync;
const setStorage = wx.setStorageSync;
const { authStore } = require('../.test-build/stores/auth.js');
const http = require('../.test-build/services/http.js');
const originalRequest = http.request;
const { captureAccountCacheScope, readAccountCache } = require('../.test-build/utils/account-cache.js');
const { bindAccountPage } = require('../.test-build/utils/account-page.js');
const { checkinDraftStore, checkinRecordStore, readLastCheckinTargetDate, writeLastCheckinTargetDate } = require('../.test-build/services/checkins.js');
const { loadPlatformRoles, clearPlatformRolesCache } = require('../.test-build/services/platform.js');
const { runPendingOperation, hasPendingOperation } = require('../.test-build/utils/pending-operation.js');
const { restoreSession, logoutImmediately } = require('../.test-build/services/auth.js');
const future = '2999-01-01T00:00:00Z';
const tick = () => new Promise(resolve => setImmediate(resolve));
function install(id = 'A') { authStore.setSession(`access-${id}`, `refresh-${id}`, { id, status:'ACTIVE' }, future, future); return captureAccountCacheScope(); }
const draft = (text = 'private A') => ({ activityId:'activity', title:'title', text, updatedAt:future });
const record = (text = 'record A', owner = true) => ({ id:'record', activityId:'activity', text, isOwner:owner, isActivityOwner:owner, status:'VALID', versionId:'v1', submittedAt:future, versions:[], updatedAt:future });
function ok(input, data) { input.success({ statusCode:200, header:{}, data:{ code:'OK', data } }); }
function denied(input) { input.success({ statusCode:404, header:{}, data:{ code:'RESOURCE_NOT_FOUND', message:'hidden' } }); }
const errorResult = promise => promise.then(value => ({ value }), error => ({ error }));
const disposers = [];
const pages = [];
global.Page = definition => pages.push(definition);
require('../.test-build/feature-pages/checkin-edit/index.js');
require('../.test-build/feature-pages/checkin-submit/index.js');
const history = require('../.test-build/services/checkin-history.js').checkinHistoryService;
const originalDetail = history.detail;
const reminders = require('../.test-build/services/reminders.js');
const originalHarvest = reminders.harvestSubscribeQuota;
function page(index) {
  const result = { ...pages[index], data:structuredClone(pages[index].data), setData(patch) { Object.assign(this.data,patch); } };
  result.accountPage = bindAccountPage(result,{ record:null, text:'', diaryTitle:'', canSave:false, canSubmit:false, busy:false });
  disposers.push(() => result.accountPage.dispose());
  return result;
}

describe('P0-08 account-bound caches', { concurrency:false }, () => {
  beforeEach(() => {
    wx.removeStorageSync = removeStorage; wx.getStorageInfoSync = getInfo; wx.setStorageSync = setStorage;
    http.request = originalRequest;
    authStore.clearSession(); local.clear(); requests.length = 0; toasts.length = 0;
    clearPlatformRolesCache();
  });
  afterEach(() => { for(const dispose of disposers.splice(0)) dispose(); http.request = originalRequest; wx.removeStorageSync = removeStorage; wx.setStorageSync = setStorage; history.detail = originalDetail; reminders.harvestSubscribeQuota = originalHarvest; });

  it('edit page rejects a late detail success before caching owner flags', async () => {
    install(); const view=page(0); view.data.id='record'; let finish;
    history.detail=()=>new Promise(resolve=>{finish=resolve;});
    const loading=view.bootstrap(); install('B');
    finish({ id:'record',userId:'A',activityId:'activity',version:{ id:'v1',title:'A title',contentText:'A secret',files:[] },status:'VALID' });
    await loading;
    assert.equal(checkinRecordStore.load('record'),null); assert.equal(view.data.record,null); assert.equal(view.data.text,''); assert.equal(requests.length,0);
  });

  it('edit page does not fall back to a captured A record after a late failure', async () => {
    const a=install(); checkinRecordStore.save(record(),a); const view=page(0); view.data.id='record'; let fail;
    history.detail=()=>new Promise((_,reject)=>{fail=reject;});
    const loading=view.bootstrap(); install('B'); fail(new Error('offline')); await loading;
    assert.equal(view.data.record,null); assert.equal(view.data.canSave,false); assert.equal(requests.length,0);
  });

  it('old submit page cannot save an A form under the new account', () => {
    install();
    const view={ ...pages[1],data:structuredClone(pages[1].data),setData(patch){Object.assign(this.data,patch);},bootstrap:async()=>{} };
    view.onLoad({ activityId:'activity' }); disposers.push(()=>view.onUnload());
    Object.assign(view.data,{ text:'A secret',diaryTitle:'A title',attachmentItems:[{tempPath:'/A-private.jpg'}],importedAudioPath:'/A.wav' });
    install('B'); view.saveDraft(); assert.equal(checkinDraftStore.load('activity'),null); assert.equal(toasts.length,0);
    assert.deepEqual(view.data.attachmentItems,[]); assert.equal(view.data.importedAudioPath,''); assert.equal(view.data.text,'');
  });

  it('switching accounts while subscription quota waits prevents sending the old submission', async () => {
    install(); const view=page(1); Object.assign(view.data,{ activityId:'activity',text:'A secret',canSubmit:true }); view.refreshReady=()=>{};
    let finish; reminders.harvestSubscribeQuota=()=>new Promise(resolve=>{finish=resolve;});
    const submitting=view.onSubmit(); install('B'); finish(); await submitting;
    assert.equal(requests.length,0); assert.equal(checkinDraftStore.load('activity'),null); assert.equal(view.data.text,''); assert.equal(view.data.busy,false);
  });

  it('stores draft, record and last target under owner-specific keys', () => {
    const scope = install();
    assert.equal(checkinDraftStore.save(draft(), scope), true);
    assert.equal(checkinRecordStore.save(record(), scope), true);
    assert.equal(writeLastCheckinTargetDate('activity', '2026-12-21', scope), true);
    assert.equal(checkinDraftStore.load('activity').text, 'private A');
    assert.equal(checkinRecordStore.load('record').isOwner, true);
    assert.equal(readLastCheckinTargetDate('activity'), '2026-12-21');
    const keys = [...local.keys()].filter(key => key.startsWith('easyhe_account_cache_v1:'));
    assert.equal(keys.length, 3); assert.ok(keys.every(key => key.includes(':A:')));
    assert.equal(local.has('easyhe_checkin_draft_activity'), false);
  });

  it('B cannot read A data or owner flags for the same activity/record IDs', () => {
    const a = install(); checkinDraftStore.save(draft(), a); checkinRecordStore.save(record(), a); writeLastCheckinTargetDate('activity','A-day',a);
    const b = install('B');
    assert.equal(checkinDraftStore.load('activity'), null); assert.equal(checkinRecordStore.load('record'), null); assert.equal(readLastCheckinTargetDate('activity'), null);
    checkinDraftStore.save(draft('private B'), b); checkinRecordStore.save(record('record B',false), b);
    assert.equal(checkinRecordStore.load('record').isOwner, false);
    assert.equal(checkinDraftStore.load('activity').text, 'private B');
  });

  it('old A writes, clears and version appends cannot affect B caches', () => {
    const a = install(); checkinDraftStore.save(draft(),a);
    const b = install('B'); checkinDraftStore.save(draft('B'),b); checkinRecordStore.save(record('B',false),b); writeLastCheckinTargetDate('activity','B-day',b);
    assert.equal(checkinDraftStore.save(draft('late A'),a), false);
    assert.equal(checkinDraftStore.clear('activity',a), false);
    assert.equal(checkinRecordStore.save(record('late A'),a), false);
    assert.equal(checkinRecordStore.appendVersion('record',{ operation:'DELETE',versionId:'old',at:future },{ text:'late A',isOwner:true },a), null);
    assert.equal(writeLastCheckinTargetDate('activity','late-A-day',a), false);
    assert.equal(checkinDraftStore.load('activity').text, 'B'); assert.equal(checkinRecordStore.load('record').text, 'B'); assert.equal(readLastCheckinTargetDate('activity'),'B-day');
  });

  it('an old scope cannot revive data after A→B→A or a new login by the same user', () => {
    const a = install(); checkinDraftStore.save(draft(),a);
    install('B'); const nextA = install(); checkinDraftStore.save(draft('new A'),nextA);
    assert.equal(checkinDraftStore.save(draft('old A'),a), false);
    assert.equal(checkinDraftStore.load('activity').text,'new A');
    install(); assert.equal(checkinDraftStore.load('activity'),null);
  });

  it('clears only private cache families and leaves unrelated preferences intact', () => {
    const a = install(); checkinDraftStore.save(draft(),a); checkinRecordStore.save(record(),a);
    local.set('easyhe_checkin_draft_legacy',draft('unowned')); local.set('easyhe_checkin_record_legacy',record()); local.set('easyhe_checkin_last_target_legacy','old-day');
    local.set('theme','dark'); local.set('privacy-consent',true);
    authStore.clearSession();
    assert.equal(local.get('theme'),'dark'); assert.equal(local.get('privacy-consent'),true);
    assert.ok([...local.keys()].every(key => !key.startsWith('easyhe_account_cache_v1:') && !key.startsWith('easyhe_checkin_')));
  });

  it('anonymous calls neither read legacy private data nor write an unowned draft', () => {
    local.set('easyhe_checkin_draft_activity',draft('legacy')); local.set('easyhe_checkin_record_record',record());
    assert.equal(checkinDraftStore.load('activity'),null); assert.equal(checkinRecordStore.load('record'),null);
    assert.equal(checkinDraftStore.save(draft(),null),false); assert.equal(checkinDraftStore.save(draft()),false);
  });

  it('does not migrate unowned legacy data to a newly logged-in account', () => {
    local.set('easyhe_checkin_draft_activity',draft('unknown owner'));
    install('B'); assert.equal(checkinDraftStore.load('activity'),null); assert.equal(local.has('easyhe_checkin_draft_activity'),false);
  });

  it('refuses a cache entry whose owner metadata does not match its namespace', () => {
    const a = install(); checkinDraftStore.save(draft(),a);
    const key = [...local.keys()].find(key => key.includes(':checkin-draft:'));
    local.set(key, { ownerId:'B', value:draft('wrong owner') });
    assert.equal(checkinDraftStore.load('activity'),null);
  });

  it('copies cache values rather than allowing callers to mutate stored private data', () => {
    const scope = install(); const input = record(); checkinRecordStore.save(input,scope); input.isOwner = false;
    const loaded = checkinRecordStore.load('record'); loaded.text='mutated'; loaded.versions.push({ operation:'DELETE' });
    assert.equal(checkinRecordStore.load('record').text,'record A'); assert.equal(checkinRecordStore.load('record').versions.length,0);
  });

  it('keeps namespaces isolated when physical cleanup fails, and still clears credentials', () => {
    const a = install(); checkinDraftStore.save(draft(),a);
    wx.removeStorageSync = key => { if(key.includes('account_cache_v1')) throw new Error('storage busy'); removeStorage(key); };
    authStore.clearSession(); assert.equal(authStore.getState().isAuthenticated,false);
    install('B'); assert.equal(checkinDraftStore.load('activity'),null);
    assert.ok([...local.keys()].some(key => key.includes(':A:'))); // failed physical erase is disclosed, never read as B
  });

  it('continues clearing other credentials if removal of one key fails', () => {
    install();
    wx.removeStorageSync = key => { if(key === 'easyhe_access_token') throw new Error('busy'); removeStorage(key); };
    authStore.clearSession(); assert.equal(authStore.getState().isAuthenticated,false);
    assert.equal(local.has('easyhe_refresh_token'),false); assert.equal(local.has('easyhe_user'),false);
    assert.equal(captureAccountCacheScope(),null);
  });

  it('does not report a draft write as successful if storage is unavailable', () => {
    const a = install(); wx.setStorageSync = () => { throw new Error('full'); };
    assert.equal(checkinDraftStore.save(draft(),a),false);
  });

  it('token rotation, metadata updates and unchanged restore retain the same owner scope', () => {
    const a = install(); checkinDraftStore.save(draft(),a); const version=authStore.getSessionVersion();
    assert.equal(authStore.rotateSession(version,'rotated','rotated-refresh',{ id:'A',status:'ACTIVE' },future,future),true);
    authStore.updateUser(version,{ id:'A',status:'ACTIVE',nickname:'updated' }); authStore.restore();
    assert.equal(captureAccountCacheScope(),a); assert.equal(checkinDraftStore.load('activity').text,'private A');
  });

  it('inactive account metadata revokes access to private caches', () => {
    const a=install(); checkinDraftStore.save(draft(),a);
    authStore.updateUser(authStore.getSessionVersion(),{ id:'A',status:'DELETED' });
    assert.equal(captureAccountCacheScope(),null); assert.equal(checkinDraftStore.load('activity'),null); assert.equal(checkinDraftStore.save(draft(),a),false);
  });

  it('legacy setState identity changes also clear and fence account data', () => {
    const a=install(); checkinDraftStore.save(draft(),a);
    authStore.setState({ user:{ id:'B',status:'ACTIVE' } });
    assert.equal(checkinDraftStore.load('activity'),null); assert.equal(checkinDraftStore.save(draft(),a),false);
  });

  it('cold restore retains only the restored user namespace, without adopting legacy data', () => {
    const a=install(); checkinDraftStore.save(draft(),a);
    local.set('easyhe_account_cache_v1:B:checkin-draft:activity',{ownerId:'B',value:draft('B')}); local.set('easyhe_checkin_draft_activity',draft('legacy'));
    const script=`
      const assert=require('node:assert/strict'); const fs=require('node:fs');
      const values=new Map(JSON.parse(fs.readFileSync(0,'utf8')));
      global.wx={getAccountInfoSync:()=>({miniProgram:{envVersion:'release'}}),getStorageSync:k=>values.get(k)||'',setStorageSync:(k,v)=>values.set(k,v),removeStorageSync:k=>values.delete(k),getStorageInfoSync:()=>({keys:[...values.keys()]})};
      const {authStore}=require('./.test-build/stores/auth.js'); authStore.restore();
      const {checkinDraftStore}=require('./.test-build/services/checkins.js');
      assert.equal(checkinDraftStore.load('activity').text,'private A');
      assert.equal(values.has('easyhe_checkin_draft_activity'),false);
      assert.equal([...values.keys()].some(k=>k.includes('cache_v1:B:')),false);
    `;
    const run=spawnSync(process.execPath,['-e',script],{cwd:process.cwd(),input:JSON.stringify([...local]),encoding:'utf8'});
    assert.equal(run.status,0,run.stderr);
  });

  it('cached SUPER roles cannot be reused by another account', async () => {
    install(); const first=loadPlatformRoles(); ok(requests[0],{ roles:['PLATFORM_SUPER'] }); assert.deepEqual(await first,['PLATFORM_SUPER']);
    install('B'); const second=loadPlatformRoles(); assert.equal(requests.length,2); ok(requests[1],{ roles:[] }); assert.deepEqual(await second,[]);
  });

  it('role arrays returned to callers cannot mutate the cached permissions', async () => {
    install(); const first=loadPlatformRoles(); ok(requests[0],{ roles:['PLATFORM_SUPPORT'] }); const roles=await first; roles.push('PLATFORM_SUPER');
    assert.deepEqual(await loadPlatformRoles(),['PLATFORM_SUPPORT']); assert.equal(requests.length,1);
  });

  it('does not request or expose platform roles anonymously', async () => {
    assert.deepEqual(await loadPlatformRoles(),[]); assert.equal(requests.length,0);
  });

  it('an old successful role request cannot refill cache after a switch, even if the HTTP layer already resolved', async () => {
    install(); let finish;
    http.request=()=>new Promise(resolve=>{finish=resolve;});
    const old=errorResult(loadPlatformRoles()); install('B'); finish({ roles:['PLATFORM_SUPER'] });
    assert.equal((await old).error.code,'SESSION_CHANGED');
    http.request=originalRequest; const current=loadPlatformRoles(); ok(requests[0],{ roles:[] }); assert.deepEqual(await current,[]);
  });

  it('an old 404 cannot erase the new account permissions', async () => {
    install(); let fail;
    http.request=()=>new Promise((_,reject)=>{fail=reject;});
    const old=errorResult(loadPlatformRoles()); install('B');
    http.request=originalRequest; const current=loadPlatformRoles(); ok(requests[0],{ roles:['PLATFORM_MODERATOR'] }); await current;
    fail(new http.AppError('hidden','RESOURCE_NOT_FOUND')); assert.equal((await old).error.code,'SESSION_CHANGED');
    assert.deepEqual(await loadPlatformRoles(),['PLATFORM_MODERATOR']);
  });

  it('explicit invalidation fences a pending role response in the same session', async () => {
    install(); let finish; http.request=()=>new Promise(resolve=>{finish=resolve;});
    const old=errorResult(loadPlatformRoles()); clearPlatformRolesCache(); finish({ roles:['PLATFORM_SUPER'] });
    assert.equal((await old).error.code,'CACHE_INVALIDATED');
    http.request=originalRequest; const current=loadPlatformRoles(); ok(requests[0],{ roles:[] }); assert.deepEqual(await current,[]);
  });

  it('new forced results win over out-of-order older permissions', async () => {
    install(); const callbacks=[]; http.request=()=>new Promise(resolve=>callbacks.push(resolve));
    const old=errorResult(loadPlatformRoles()); const fresh=loadPlatformRoles(true);
    callbacks[1]({ roles:[] }); assert.deepEqual(await fresh,[]);
    callbacks[0]({ roles:['PLATFORM_SUPER'] }); assert.equal((await old).error.code,'CACHE_INVALIDATED'); assert.deepEqual(await loadPlatformRoles(),[]);
  });

  it('concurrent non-forced cache misses share one request', async () => {
    install(); const one=loadPlatformRoles(); const two=loadPlatformRoles(); assert.equal(requests.length,1);
    ok(requests[0],{ roles:['PLATFORM_MODERATOR'] }); assert.deepEqual(await Promise.all([one,two]),[['PLATFORM_MODERATOR'],['PLATFORM_MODERATOR']]);
  });

  it('404 caches an empty result only for the current account', async () => {
    install(); const one=loadPlatformRoles(); denied(requests[0]); assert.deepEqual(await one,[]); assert.deepEqual(await loadPlatformRoles(),[]); assert.equal(requests.length,1);
  });

  it('invalidates pending operation bodies immediately at an account boundary', async () => {
    install(); await assert.rejects(runPendingOperation('draft-operation','test',{ text:'private request' },async()=>{throw new http.AppError('timeout','TIMEOUT');}));
    assert.equal(hasPendingOperation('draft-operation'),true); authStore.clearSession(); assert.equal(hasPendingOperation('draft-operation'),false);
  });

  it('page state is scrubbed immediately and late setData is ignored after logout', () => {
    install(); const page={data:{text:'private A',isOwner:true},setData(patch){Object.assign(this.data,patch);}};
    const bound=bindAccountPage(page,{text:'',isOwner:false}); disposers.push(bound.dispose);
    authStore.clearSession(); assert.equal(page.data.text,''); assert.equal(page.data.isOwner,false); assert.equal(bound.current(),false);
    page.setData({text:'late A',isOwner:true}); assert.equal(page.data.text,''); assert.equal(page.data.isOwner,false);
  });

  it('disposed pages cannot accept delayed results even when the user stays logged in', () => {
    install(); const page={data:{text:''},setData(patch){Object.assign(this.data,patch);}};
    const bound=bindAccountPage(page,{text:''}); bound.dispose(); page.setData({text:'late'}); assert.equal(page.data.text,'');
  });

  it('logout immediately clears sensitive caches before the revocation response arrives', async () => {
    const a=install(); checkinDraftStore.save(draft(),a); const logout=logoutImmediately();
    assert.equal(captureAccountCacheScope(),null); assert.equal(checkinDraftStore.load('activity'),null);
    install('B'); ok(requests[0],null); await logout; assert.equal(authStore.getState().user.id,'B');
  });

  it('a restored session identity mismatch clears private data instead of keeping the wrong stored owner', async () => {
    const a=install(); checkinDraftStore.save(draft(),a); const restoring=restoreSession(); ok(requests[0],{ id:'B',status:'ACTIVE' });
    assert.equal(await restoring,null); assert.equal(authStore.getState().isAuthenticated,false); assert.equal(checkinDraftStore.load('activity'),null);
  });
});
