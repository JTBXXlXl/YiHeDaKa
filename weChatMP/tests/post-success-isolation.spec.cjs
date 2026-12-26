const {beforeEach,afterEach,describe,it}=require('node:test');
const assert=require('node:assert/strict');
const local=new Map();let primaryCalls=0,navFails=false;const timers=[];
const storageSet=(key,value)=>local.set(key,value);
global.wx={getAccountInfoSync:()=>({miniProgram:{envVersion:'release'}}),getStorageSync:key=>local.get(key)||'',setStorageSync:storageSet,removeStorageSync:key=>local.delete(key),getStorageInfoSync:()=>({keys:[...local.keys()]}),getRandomValues:o=>o.success({randomValues:new Uint8Array(o.length).fill(7).buffer}),request:()=>{throw new Error('Unexpected real API request');},showToast(){},disableAlertBeforeUnload(){},navigateBack:o=>{if(navFails)o.fail?.({errMsg:'navigation failed'});else o.success?.({});},redirectTo:o=>{if(navFails)o.fail?.({errMsg:'navigation failed'});else o.success?.({});}};
const pages=[];global.Page=value=>pages.push(value);
const {authStore}=require('../.test-build/stores/auth.js');
const checkins=require('../.test-build/services/checkins.js');
const {activityService}=require('../.test-build/services/activities.js');
const profileModule=require('../.test-build/services/user-profile.js');
const reminders=require('../.test-build/services/reminders.js');
const {fileService}=require('../.test-build/services/files.js');
const {contentSafetyDraftService}=require('../.test-build/services/content-safety-drafts.js');
const http=require('../.test-build/services/http.js');
require('../.test-build/feature-pages/checkin-submit/index.js');
require('../.test-build/feature-pages/checkin-edit/index.js');
require('../.test-build/feature-pages/activity-create/index.js');
require('../.test-build/pages/profile-edit/index.js');
const original={
  create:checkins.checkinService.create, edit:checkins.checkinService.edit,clear:checkins.checkinDraftStore.clear,save:checkins.checkinRecordStore.save,append:checkins.checkinRecordStore.appendVersion,
  profileUpdate:profileModule.userProfileService.update,profileGet:profileModule.userProfileService.get,uploadAvatar:profileModule.uploadAvatarImage,request:http.request,
};
const profile=()=>({id:'A',status:'ACTIVE',nickname:'名字',bio:'描述',avatarUrl:null});
function page(index){return{...pages[index],data:structuredClone(pages[index].data),setData(patch){Object.assign(this.data,patch);}};}
function submitPage(){const p=page(0);Object.assign(p.data,{activityId:'activity',activity:{id:'activity',title:'活动',ownerId:'A',capabilities:{canManage:true}},canSubmit:true,diaryTitle:'打卡标题',text:'正文',idempotencyKey:'stable-key'});p.refreshReady=()=>{};p.clearLeaveGuard=()=>{};return p;}
function editPage(){const p=page(1);Object.assign(p.data,{id:'record',canEditForm:true,canSave:true,diaryTitle:'新标题'});p.buildPayload=()=>({input:{title:'新标题'},empty:false,titleError:''});return p;}
function activityPage(editingId='',published=false){const p=page(2);Object.assign(p.data,{editingId,editReady:true,publishedLocked:published,title:'活动标题',startDate:'2026-12-01',endDate:'2026-12-03'});return p;}
function profilePage(){const p=page(3);Object.assign(p.data,{loading:false,nickname:'名字',bio:'描述',canSave:true});return p;}
function flushTimers(){for(const fn of timers.splice(0))fn();}
const originalTimeout=global.setTimeout;
describe('P1-04 committed business results survive ancillary failures',{concurrency:false},()=>{
  beforeEach(()=>{
    authStore.clearSession();authStore.setSession('access-A','refresh-A',{id:'A',status:'ACTIVE'});primaryCalls=0;navFails=false;
    global.setTimeout=fn=>{timers.push(fn);return 1;};wx.setStorageSync=storageSet;
    checkins.checkinDraftStore.clear=original.clear;checkins.checkinRecordStore.save=original.save;checkins.checkinRecordStore.appendVersion=original.append;
    checkins.checkinService.create=async()=>{primaryCalls++;return{id:'record',versionId:'v1',status:'VALID',targetDate:'2026-12-21',submittedAt:new Date().toISOString()};};
    checkins.checkinService.edit=async()=>{primaryCalls++;return{versionId:'v2',status:'VALID'};};
    activityService.create=async()=>{primaryCalls++;return{id:'created'};};activityService.update=async id=>{primaryCalls++;return{id};};
    profileModule.userProfileService.update=async()=>{primaryCalls++;return profile();};profileModule.userProfileService.get=async()=>profile();profileModule.uploadAvatarImage=async()=>({fileId:'avatar',displayUrl:'/avatar'});
    reminders.harvestSubscribeQuota=async()=>{};reminders.reminderService.updateActivitySettings=async()=>({});
    contentSafetyDraftService.updateProfile=async()=>({});contentSafetyDraftService.retryProfile=async()=>{primaryCalls++;return profile();};
    fileService.metadata=async()=>({auditStatus:'PENDING'});http.request=original.request;
  });
  afterEach(()=>{global.setTimeout=originalTimeout;timers.length=0;wx.setStorageSync=storageSet;http.request=original.request;});

  for(const effect of ['draft-clear','record-save','leave-guard'])it(`submission remains successful after ${effect} throws`,async()=>{
    const p=submitPage();if(effect==='draft-clear')checkins.checkinDraftStore.clear=()=>{throw new Error('local failure');};if(effect==='record-save')checkins.checkinRecordStore.save=()=>{throw new Error('local failure');};if(effect==='leave-guard')p.clearLeaveGuard=()=>{throw new Error('SDK failure');};
    await p.onSubmit();assert.equal(p.data.submitted,true);assert.equal(p.data.resultId,'record');await p.onSubmit();assert.equal(primaryCalls,1);assert.doesNotMatch(p.data.notice,/提交失败/);
  });
  it('a storage false result is a secondary warning, not a new submission',async()=>{
    const p=submitPage();checkins.checkinRecordStore.save=()=>false;await p.onSubmit();assert.equal(p.data.submitted,true);assert.match(p.data.notice,/已提交/);await p.onSubmit();assert.equal(primaryCalls,1);
  });
  it('a failed success toast never releases the completed submission',async()=>{
    const p=submitPage();const presentation=require('../.test-build/utils/ui-overlay.js');const toast=presentation.showToast;presentation.showToast=()=>{throw new Error('toast failed');};try{await p.onSubmit();assert.equal(p.data.submitted,true);await p.onSubmit();assert.equal(primaryCalls,1);}finally{presentation.showToast=toast;}
  });
  for(const effect of ['record-append','navigation-callback','navigation-throw'])it(`editing stays committed after ${effect}`,async()=>{
    const p=editPage();const redirect=wx.redirectTo;if(effect==='record-append')checkins.checkinRecordStore.appendVersion=()=>{throw new Error('local failed');};if(effect==='navigation-callback')navFails=true;if(effect==='navigation-throw')wx.redirectTo=()=>{throw new Error('SDK failed');};
    try{await p.onSave();assert.equal(p.data.canEditForm,false);assert.match(p.data.notice,/已保存/);await p.onSave();assert.equal(primaryCalls,1);}finally{wx.redirectTo=redirect;}
  });
  for(const mode of ['create','draft','published'])it(`${mode} activity retains its result when reminders fail`,async()=>{
    const p=activityPage(mode==='create'?'':'existing',mode==='published');let reminderCalls=0;p.saveReminderSettings=async()=>{reminderCalls++;throw new Error('reminder failed');};
    await p.submit();assert.equal(p.data.error,'');assert.match(p.data.successNotice,/已保存/);await p.submit();assert.equal(primaryCalls,1);assert.ok(reminderCalls>=1);
  });
  it('activity navigation callback failure is visible and does not create another activity',async()=>{
    const p=activityPage();navFails=true;await p.submit();assert.match(p.data.successNotice,/已保存/);assert.match(p.data.successNotice,/返回|跳转|打开/);await p.submit();assert.equal(primaryCalls,1);
  });
  it('activity navigation synchronous failure does not become save failure',async()=>{
    const p=activityPage();const redirect=wx.redirectTo;wx.redirectTo=()=>{throw new Error('navigation failed');};try{await p.submit();assert.equal(p.data.error,'');await p.submit();assert.equal(primaryCalls,1);}finally{wx.redirectTo=redirect;}
  });
  it('a successful create clears owned upload sessions before any secondary failure',async()=>{
    const p=activityPage();p.overviewSessionByFileId={image:'session'};p.saveReminderSettings=async()=>{throw new Error('reminder failed');};await p.submit();assert.deepEqual(p.overviewSessionByFileId,{});assert.equal(p.pendingKey,'');
  });
  it('a real new edit after activity creation updates that same saved ID',async()=>{
    const p=activityPage();p.saveReminderSettings=async()=>{throw new Error('reminder failed');};await p.submit();p.data.title='新活动标题';p.markDirty();await p.submit();assert.equal(p.data.editingId,'created');assert.equal(primaryCalls,2);
  });
  it('profile success survives the follow-up avatar metadata failure',async()=>{
    const p=profilePage();p.data.avatarLocalPath='/local.jpg';fileService.metadata=async()=>{throw new Error('metadata unavailable');};await p.submit();flushTimers();assert.equal(p.data.error,'');assert.match(p.data.successNotice,/已保存/);await p.submit();assert.equal(primaryCalls,1);
  });
  it('a nonpending invisible avatar does not turn the profile write into failure',async()=>{
    const p=profilePage();p.data.avatarLocalPath='/local.jpg';fileService.metadata=async()=>({auditStatus:'REJECTED'});await p.submit();assert.equal(p.data.error,'');assert.match(p.data.successNotice,/已保存/);await p.submit();assert.equal(primaryCalls,1);
  });
  it('a consumed profile safety draft is not retried after follow-up GET fails',async()=>{
    const p=profilePage();p.data.safetyDraftId='draft';profileModule.userProfileService.get=async()=>{throw new Error('follow-up unavailable');};await p.submit();assert.equal(p.data.safetyDraftId,'');assert.equal(p.data.error,'');await p.submit();assert.equal(primaryCalls,1);
  });
  it('profile navigation failure is secondary and can only retry navigation',async()=>{
    const p=profilePage();navFails=true;await p.submit();flushTimers();assert.match(p.data.successNotice,/已保存/);assert.match(p.data.successNotice,/返回/);await p.submit();assert.equal(primaryCalls,1);
  });
  it('allows an explicit new profile edit after a completed save',async()=>{
    const p=profilePage();navFails=true;await p.submit();p.onNicknameInput({detail:{value:'新的名字'}});await p.submit();assert.equal(primaryCalls,2);
  });
  it('profile PUT resolves even if writing its local user cache fails',async()=>{
    profileModule.userProfileService.update=original.profileUpdate;http.request=async()=>{primaryCalls++;return profile();};wx.setStorageSync=()=>{throw new Error('storage full');};
    const saved=await profileModule.userProfileService.update({nickname:'名字'});assert.equal(saved.id,'A');assert.equal(saved.localSyncFailed,true);assert.equal(authStore.getState().user.nickname,'名字');assert.equal(primaryCalls,1);
  });
  it('a temporary failure rendering the submission result does not permit another create',async()=>{
    const p=submitPage();const set=p.setData.bind(p);let once=true;p.setData=patch=>{if(patch.submitted&&once){once=false;throw new Error('view unavailable');}set(patch);};await p.onSubmit();await p.onSubmit();assert.equal(primaryCalls,1);assert.equal(p.data.resultId,'record');assert.equal(p.data.submitted,true);
  });
  it('a null local edit cache result is reported separately from the saved version',async()=>{
    const p=editPage();checkins.checkinRecordStore.appendVersion=()=>null;await p.onSave();assert.equal(p.data.saveCompleted,true);assert.match(p.data.notice,/已保存.*本地/);await p.onSave();assert.equal(primaryCalls,1);
  });
  it('retrying failed reminder settings only retries that step and then opens the same activity',async()=>{
    const p=activityPage();let reminders=0;p.saveReminderSettings=async()=>{if(++reminders===1)throw new Error('temporary');};await p.submit();assert.match(p.data.successNotice,/提醒/);await p.submit();assert.equal(reminders,2);assert.equal(primaryCalls,1);assert.equal(p.data.editingId,'created');
  });
  it('a local sync failure cannot turn a different server identity into success',async()=>{
    profileModule.userProfileService.update=original.profileUpdate;http.request=async()=>({...profile(),id:'B'});wx.setStorageSync=()=>{throw new Error('storage failed');};await assert.rejects(profileModule.userProfileService.update({nickname:'名字'}),{code:'SESSION_CHANGED'});assert.equal(authStore.getState().user.id,'A');
  });
  it('a switched account cannot receive the old confirmed profile or memory fallback',async()=>{
    profileModule.userProfileService.update=original.profileUpdate;let finish;http.request=()=>new Promise(resolve=>{finish=resolve;});const pending=profileModule.userProfileService.update({nickname:'名字'});authStore.setSession('B','B-refresh',{id:'B',status:'ACTIVE'});wx.setStorageSync=()=>{throw new Error('storage failed');};finish(profile());await assert.rejects(pending,{code:'SESSION_CHANGED'});assert.equal(authStore.getState().user.id,'B');
  });
  it('a new profile edit discards late avatar metadata from the previous successful save',async()=>{
    const p=profilePage();p.data.avatarLocalPath='/local.jpg';let finish;fileService.metadata=()=>new Promise(resolve=>{finish=resolve;});const saving=p.submit();for(let i=0;i<6&&!finish;i++)await Promise.resolve();assert.ok(finish);p.onNicknameInput({detail:{value:'后续修改'}});finish({auditStatus:'PENDING'});await saving;assert.equal(p.data.nickname,'后续修改');assert.equal(p.data.saveCompleted,false);assert.equal(p.data.successNotice,'');
  });
  it('an old navigation failure cannot overwrite a new profile edit',async()=>{
    const p=profilePage();const back=wx.navigateBack;let fail;wx.navigateBack=input=>{fail=input.fail;};try{await p.submit();p.onNicknameInput({detail:{value:'后续修改'}});fail();assert.equal(p.data.successNotice,'');assert.equal(p.data.saveCompleted,false);}finally{wx.navigateBack=back;}
  });
  for(const operation of ['DELETE','VOID'])it(`editor ${operation} keeps its confirmed state when local cache fails`,async()=>{
    const p=editPage();p.data.voidReason='管理原因';const remove=checkins.checkinService.remove,voidRecord=checkins.checkinService.void;
    const execute=async()=>{primaryCalls++;return{status:operation==='DELETE'?'DELETED':'VOID',versionId:'v3'};};checkins.checkinService.remove=execute;checkins.checkinService.void=execute;
    checkins.checkinRecordStore.appendVersion=()=>{throw new Error('local failure');};
    try{await p.runLifecycle(operation);assert.equal(p.data.saveCompleted,true);assert.match(p.data.notice,/已删除|已作废/);await p.runLifecycle(operation);assert.equal(primaryCalls,1);}finally{checkins.checkinService.remove=remove;checkins.checkinService.void=voidRecord;}
  });
  it('a subscriber exception after profile metadata publication cannot reject the confirmed PUT',async()=>{
    profileModule.userProfileService.update=original.profileUpdate;http.request=async()=>profile();let fail=false;const unsubscribe=authStore.subscribe(()=>{if(fail)throw new Error('view listener failed');});fail=true;
    try{const saved=await profileModule.userProfileService.update({nickname:'名字'});assert.equal(saved.id,'A');assert.equal(saved.localSyncFailed,true);assert.equal(authStore.getState().user.nickname,'名字');}finally{unsubscribe();}
  });
  for(const type of ['submit','edit','activity','profile'])it(`${type} primary failure remains a primary failure`,async()=>{
    const error=new http.AppError('主操作未保存','VALIDATION_FAILED');let p;
    if(type==='submit'){p=submitPage();checkins.checkinService.create=async()=>{throw error;};await p.onSubmit();assert.equal(p.data.submitted,false);}
    if(type==='edit'){p=editPage();checkins.checkinService.edit=async()=>{throw error;};await p.onSave();assert.equal(p.data.canEditForm,true);}
    if(type==='activity'){p=activityPage();activityService.create=async()=>{throw error;};await p.submit();assert.match(p.data.error,/主操作未保存/);}
    if(type==='profile'){p=profilePage();profileModule.userProfileService.update=async()=>{throw error;};await p.submit();assert.match(p.data.error,/主操作未保存/);}
  });
});
