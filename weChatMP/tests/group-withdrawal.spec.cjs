const { beforeEach,describe,it }=require('node:test');
const assert=require('node:assert/strict');
const local=new Map();let calls=[];let handler;
global.wx={getAccountInfoSync:()=>({miniProgram:{envVersion:'release'}}),getStorageSync:k=>local.get(k)||'',setStorageSync:(k,v)=>local.set(k,v),removeStorageSync:k=>local.delete(k),getStorageInfoSync:()=>({keys:[...local.keys()]}),request:input=>{calls.push(input);handler(input);},navigateTo(){}};
let definition;global.Page=value=>{definition=value;};
const {groupService}=require('../.test-build/services/groups.js');
const {authStore}=require('../.test-build/stores/auth.js');
const {AppError}=require('../.test-build/services/http.js');
const reminders=require('../.test-build/services/reminders.js');
require('../.test-build/pages/group-search/index.js');
const originalWithdraw=groupService.withdrawPending;
const ok=(input,data)=>input.success({statusCode:200,header:{},data:{code:'OK',data}});
const fail=(input,code='CONFLICT',statusCode=409)=>input.success({statusCode,header:{},data:{code,message:'申请状态已变化'}});
function install(id='A'){authStore.setSession(`access-${id}`,`refresh-${id}`,{id,status:'ACTIVE'});}
function row(extra={}){return{id:'group',name:'读书圈',visibility:'DISCOVERABLE',joinPolicy:'APPROVAL',memberCount:1,applicationStatus:'PENDING',applicationId:'application-A',...extra};}
function page(){return{...definition,data:{...structuredClone(definition.data),items:[row()]},setData(patch){Object.assign(this.data,patch);}};}
const event={currentTarget:{dataset:{id:'group',action:'pending'}}};
const outcome=promise=>promise.then(value=>({value}),error=>({error}));

describe('P1-03 withdrawal never applies or joins',{concurrency:false},()=>{
  beforeEach(()=>{authStore.clearSession();install();calls=[];groupService.withdrawPending=originalWithdraw;reminders.harvestSubscribeQuota=async()=>{throw new Error('Withdrawal must not request subscribe quota');};handler=input=>{
    if(input.method==='GET')return ok(input,row());
    if(input.url.endsWith('/withdraw'))return ok(input,{id:'application-A',status:'WITHDRAWN'});
    return ok(input,{id:'side-effect',status:'PENDING',groupId:'group',userId:'A'});
  };});
  it('withdraws the known ID with exactly one write and no apply request',async()=>{
    const result=await groupService.withdrawPending('group','application-A');assert.equal(result.status,'WITHDRAWN');assert.equal(calls.length,1);assert.ok(calls[0].url.endsWith('/applications/application-A/withdraw'));
  });
  it('falls back only to GET detail when the ID is not known',async()=>{
    await groupService.withdrawPending('group');assert.deepEqual(calls.map(c=>c.method),['GET','POST']);assert.ok(calls[1].url.endsWith('/applications/application-A/withdraw'));
  });
  it('does not join when the policy switched to DIRECT',async()=>{
    handler=input=>input.method==='GET'?ok(input,row({joinPolicy:'DIRECT'})):input.url.endsWith('/withdraw')?ok(input,{id:'application-A',status:'WITHDRAWN'}):ok(input,{status:'ACTIVE',id:'joined'});
    await groupService.withdrawPending('group');assert.equal(calls.filter(c=>c.method==='POST'&&!c.url.endsWith('/withdraw')).length,0);
  });
  for(const applicationStatus of [null,'EXPIRED','APPROVED','REJECTED','WITHDRAWN'])it(`does not recreate an application when current status is ${applicationStatus}`,async()=>{
    handler=input=>input.method==='GET'?ok(input,row({applicationStatus,applicationId:null})):ok(input,{id:'recreated',status:'PENDING'});
    await assert.rejects(groupService.withdrawPending('group'),{code:'CONFLICT'});assert.equal(calls.length,1);assert.equal(calls[0].method,'GET');
  });
  it('fails safely against an old backend missing the application ID',async()=>{
    handler=input=>input.method==='GET'?ok(input,row({applicationId:undefined})):ok(input,{id:'created',status:'PENDING'});
    await assert.rejects(groupService.withdrawPending('group'),{code:'INVALID_RESPONSE'});assert.equal(calls.length,1);
  });
  it('does not show withdrawal success for an already active member',async()=>{
    handler=input=>ok(input,row({myRole:'MEMBER',applicationStatus:null,applicationId:null}));
    await assert.rejects(groupService.withdrawPending('group'),{code:'CONFLICT'});assert.equal(calls.length,1);
  });
  it('does not POST when the lookup fails',async()=>{
    handler=input=>fail(input,'RESOURCE_NOT_FOUND',404);await assert.rejects(groupService.withdrawPending('group'),{code:'RESOURCE_NOT_FOUND'});assert.equal(calls.length,1);
  });
  it('does not turn an approval race into a fresh apply attempt',async()=>{
    handler=input=>input.method==='GET'?ok(input,row()):fail(input);await assert.rejects(groupService.withdrawPending('group'),{code:'CONFLICT'});assert.equal(calls.length,2);assert.ok(calls[1].url.endsWith('/withdraw'));
  });
  for(const status of ['ACTIVE','PENDING',undefined])it(`rejects a withdrawal success envelope with business status ${status}`,async()=>{
    handler=input=>input.method==='GET'?ok(input,row()):ok(input,{id:'application-A',status});await assert.rejects(groupService.withdrawPending('group','application-A'),{code:'INVALID_RESPONSE'});
  });
  it('does not withdraw another application ID returned by a malformed response',async()=>{
    handler=input=>input.method==='GET'?ok(input,row()):ok(input,{id:'other',status:'WITHDRAWN'});await assert.rejects(groupService.withdrawPending('group','application-A'),{code:'INVALID_RESPONSE'});
  });
  it('a switch after the lookup has resolved prevents the old continuation from writing',async()=>{
    let pending;handler=input=>{pending=input;};const task=outcome(groupService.withdrawPending('group'));ok(pending,row());install('B');const result=await task;assert.equal(result.error.code,'SESSION_CHANGED');assert.equal(calls.length,1);
  });
  it('an anonymous caller does not create any request',async()=>{
    authStore.clearSession();await assert.rejects(groupService.withdrawPending('group','application-A'),{code:'SESSION_INVALID'});assert.equal(calls.length,0);
  });
  it('the real search-page handler passes the displayed ID without harvesting quota',async()=>{
    const view=page();let received;groupService.withdrawPending=async(...args)=>{received=args;return{id:'application-A',status:'WITHDRAWN'};};view.fetch=async()=>{};await view.onAction(event);assert.deepEqual(received,['group','application-A']);assert.equal(view.data.busyId,'');assert.equal(view.data.notice,'已撤销申请');
  });
  it('the search-page handler refreshes state after a conflict and never reports success',async()=>{
    const view=page();let refreshes=0;view.fetch=async()=>{refreshes++;};groupService.withdrawPending=async()=>{throw new AppError('申请状态已变化','CONFLICT');};await view.onAction(event);assert.equal(refreshes,1);assert.notEqual(view.data.notice,'已撤销申请');assert.equal(view.data.busyId,'');
  });
  it('repeated taps cannot start two concurrent withdrawals',async()=>{
    const view=page();view.fetch=async()=>{};let finish;let writes=0;groupService.withdrawPending=()=>{writes++;return new Promise(resolve=>{finish=resolve;});};const first=view.onAction(event);await view.onAction(event);finish({id:'application-A',status:'WITHDRAWN'});await first;assert.equal(writes,1);
  });
});
