const { it } = require('node:test');
const assert = require('node:assert/strict');
const storage = new Map();
global.wx = { getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }), getStorageSync: k => storage.get(k) || '', setStorageSync: (k,v) => storage.set(k,v), removeStorageSync:k=>storage.delete(k), getStorageInfoSync:()=>({keys:[...storage.keys()]}), stopPullDownRefresh() {} };
const { authStore } = require('../.test-build/stores/auth.js');
const { groupService } = require('../.test-build/services/groups.js');
const media = require('../.test-build/services/profile-media.js');
const { captureAccountCacheScope } = require('../.test-build/utils/account-cache.js');
let definition;
global.Page = value => { definition = value; };
require('../.test-build/pages/my-circles/index.js');
function setup(user='u1') {
 storage.clear();
 authStore.setSession('access-'+user, 'refresh-'+user, {id:user,status:'ACTIVE'}, '2999-01-01T00:00:00Z', '2999-01-01T00:00:00Z');
 const p={...definition,data:structuredClone(definition.data),cached:{savedAt:0,total:0,pages:{}}};
 p.setData=patch=>Object.assign(p.data,patch);
 media.resolvePreviewUrl=async()=>'';
 const calls=[];
 groupService.mine=async(page,size)=>{calls.push([page,size]);return {items:Array.from({length:Math.min(size,25-(page-1)*size)},(_,i)=>({id:'g'+((page-1)*size+i),name:'圈'+i})),total:25,pageSize:size};};
 return {p,calls};
}
async function settled(p) { for(let i=0;p.data.loading&&i<50;i++) await new Promise(r=>setImmediate(r)); }
it('shows ten circles and requires a second bottom gesture before fetching the next ten',async()=>{
 const {p,calls}=setup();p.onShow();await settled(p);
 assert.equal(p.data.items.length,10);assert.deepEqual(calls,[[1,10]]);
 p.onReachBottom();await settled(p);assert.equal(calls.length,1);assert.equal(p.data.loadArmed,true);
 p.onReachBottom();p.onReachBottom();await settled(p);
 assert.equal(p.data.items.length,20);assert.deepEqual(calls,[[1,10],[2,10]]);
});
it('revisiting restores ten initially and reuses already loaded pages without backend requests',async()=>{
 const {p,calls}=setup();p.onShow();await settled(p);p.onReachBottom();p.onReachBottom();await settled(p);
 p.onHide();p.onShow();await settled(p);assert.equal(p.data.items.length,10);
 p.onReachBottom();p.onReachBottom();await settled(p);
 assert.equal(p.data.items.length,20);assert.equal(calls.length,2);
});
it('pull-down refresh replaces cached results and fetches page one once',async()=>{
 const {p,calls}=setup();p.onShow();await settled(p);await p.onPullDownRefresh();
 assert.deepEqual(calls,[[1,10],[1,10]]);assert.equal(p.data.items.length,10);
});
it('a late response after account switching cannot populate the old page or cache',async()=>{
 const {p}=setup();let finish;
 groupService.mine=()=>new Promise(resolve=>{finish=resolve;});
 p.onShow();authStore.setSession('access-other','refresh-other',{id:'other',status:'ACTIVE'},'2999-01-01T00:00:00Z','2999-01-01T00:00:00Z');
 finish({items:[{id:'private',name:'private'}],total:1,pageSize:10});
 await new Promise(r=>setImmediate(r));
 assert.equal(p.data.items.length,0);
 assert.equal(captureAccountCacheScope().userId,'other');
});
