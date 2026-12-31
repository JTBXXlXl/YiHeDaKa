const {test,beforeEach}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
global.wx={getAccountInfoSync:()=>({miniProgram:{envVersion:'release'}}),getStorageSync:()=>'',setStorageSync(){},removeStorageSync(){},setNavigationBarTitle(){},request(){throw new Error('Unexpected real request')}};
let definition;global.Page=value=>{definition=value};
const {authStore}=require('../.test-build/stores/auth.js');
const {AppError}=require('../.test-build/services/http.js');
const {groupService,canRemoveGroupMember}=require('../.test-build/services/groups.js');
const overlay=require('../.test-build/utils/ui-overlay.js');
require('../.test-build/pages/group-members/index.js');
const tick=()=>new Promise(r=>setImmediate(r));
const defer=()=>{let resolve;const promise=new Promise(r=>{resolve=r});return {promise,resolve}};
let group,rows,removed,modals,toasts,confirm,removeCalls,listCalls,navigations;
beforeEach(()=>{
 authStore.clearSession();authStore.setSession('test-access','test-refresh',{id:'actor',status:'ACTIVE'});
 group={id:'g',name:'共读圈',status:'ACTIVE',myRole:'OWNER',myMemberStatus:'ACTIVE',showMemberList:true,memberCount:5};
 rows=[['actor','OWNER','ACTIVE'],['admin','ADMIN','ACTIVE'],['member','MEMBER','ACTIVE'],['disabled','MEMBER','DISABLED'],['left','MEMBER','LEFT']].map(([userId,role,status])=>({userId,role,status,nickname:userId,joinedAt:''}));
 removed=new Set();modals=[];toasts=[];confirm=defer();removeCalls=[];listCalls=0;
 navigations=[];wx.navigateTo=o=>{navigations.push(o.url)};
 overlay.showModal=o=>{modals.push(o);return confirm.promise};overlay.showToast=o=>{toasts.push(o);return Promise.resolve({})};
 groupService.get=async()=>({...group,memberCount:rows.length-removed.size});
 groupService.members=async()=>{listCalls++;return {items:rows.filter(r=>!removed.has(r.userId)),total:rows.length-removed.size,page:1,pageSize:10}};
 groupService.applications=async()=>({items:[],total:0,page:1,pageSize:10});
 groupService.removeMember=async(id,userId)=>{removeCalls.push([id,userId]);removed.add(userId);return {groupId:id,targetUserId:userId,memberStatus:'REMOVED'}};
});
async function page(){const p={...definition,data:structuredClone(definition.data),memberCache:[],managedGroup:null,memberSessionVersion:-1,setData(patch){Object.assign(this.data,patch)}};p.onLoad({groupId:'g'});await p.reload();return p;}
const event=userId=>({currentTarget:{dataset:{userid:userId}}});
test('owner and admin may remove ordinary active or disabled members, never self or protected roles',()=>{
 for(const role of ['OWNER','ADMIN'])for(const member of rows){
  assert.equal(canRemoveGroupMember({...group,myRole:role},member,'actor'),['member','disabled'].includes(member.userId));
 }
 for(const change of [{myRole:'MEMBER'},{status:'DISSOLVED'},{myMemberStatus:'DISABLED'}])assert.equal(canRemoveGroupMember({...group,...change},rows[2],'actor'),false);
 assert.equal(canRemoveGroupMember(group,rows[2],''),false);
});
test('only removable members receive the action; confirmation is required and cancellation does nothing',async()=>{
 const p=await page();assert.deepEqual(p.data.items.filter(m=>m.canRemove).map(m=>m.userId),['member','disabled']);
 const action=p.removeMember(event('member'));assert.equal(modals.length,1);assert.match(modals[0].content,/member/);
 assert.deepEqual(removeCalls,[]);await p.removeMember(event('disabled'));assert.equal(modals.length,1,'duplicate taps are blocked');
 confirm.resolve({confirm:false});await action;assert.deepEqual(removeCalls,[]);assert.equal(p.data.busy,false);
});
test('confirmed removal uses the adapter and reloads the list and member count',async()=>{
 const p=await page();const action=p.removeMember(event('member'));confirm.resolve({confirm:true});await action;
 assert.deepEqual(removeCalls,[['g','member']]);assert.equal(p.data.memberCount,4);
 assert.ok(!p.data.items.some(m=>m.userId==='member'));assert.equal(listCalls,2);assert.equal(p.data.busy,false);assert.equal(p.data.removingUserId,'');
 assert.ok(toasts.some(t=>t.title==='已移出圈子'));
});
test('a normal viewer, protected target or forged target cannot trigger a removal dialog',async()=>{
 const p=await page();for(const id of ['actor','admin','left','not-listed'])await p.removeMember(event(id));
 assert.equal(modals.length,0);group.myRole='MEMBER';await p.reload();await p.removeMember(event('member'));
 assert.equal(modals.length,0);assert.deepEqual(removeCalls,[]);
});
test('server refusal keeps the member and shows an actionable failure without a success toast',async()=>{
 const p=await page();groupService.removeMember=async()=>{throw new AppError('forbidden','FORBIDDEN')};
 const action=p.removeMember(event('member'));confirm.resolve({confirm:true});await action;
 assert.ok(p.data.items.some(m=>m.userId==='member'));assert.equal(p.data.memberCount,5);assert.equal(p.data.busy,false);
 assert.ok(toasts.some(t=>/无权/.test(t.title)));assert.ok(!toasts.some(t=>t.icon==='success'));
});
test('session changes or leaving the page while confirming cancel the mutation',async()=>{
 const p=await page();const action=p.removeMember(event('member'));
 authStore.setSession('other-access','other-refresh',{id:'other',status:'ACTIVE'});
 confirm.resolve({confirm:true});await action;assert.deepEqual(removeCalls,[]);
 await p.removeMember(event('member'));assert.equal(modals.length,1);
});
test('hiding the page or changing groups while confirming cannot send a stale removal',async()=>{
 for(const hide of [true,false]){
  confirm=defer();const p=await page();const action=p.removeMember(event('member'));
  if(hide)p.onHide();else p.setData({groupId:'other-group'});
  confirm.resolve({confirm:true});await action;
 }
 assert.deepEqual(removeCalls,[]);
});
test('a delayed mutation response cannot change the next account UI',async()=>{
 const p=await page(),response=defer();groupService.removeMember=()=>response.promise;
 const action=p.removeMember(event('member'));confirm.resolve({confirm:true});await tick();
 authStore.setSession('other-access','other-refresh',{id:'other',status:'ACTIVE'});
 response.resolve({memberStatus:'REMOVED'});await action;
 assert.equal(listCalls,1);assert.deepEqual(toasts,[]);
});
test('reload after removal fences a stale pagination response that still includes the removed member',async()=>{
 const p=await page(),response=defer();p.setData({hasMore:true});p.nextPage=2;p.totalCached=10;
 groupService.members=async(_id,n)=>n===2?response.promise:{items:rows.filter(r=>!removed.has(r.userId)),total:rows.length-removed.size,page:1,pageSize:10};
 const older=p.fetchPage(false);const action=p.removeMember(event('member'));confirm.resolve({confirm:true});await action;
 response.resolve({items:[rows[2]],total:5,page:2,pageSize:10});await older;
 assert.ok(!p.data.items.some(m=>m.userId==='member'));assert.equal(p.data.memberCount,4);
});
test('the more button consumes taps, with removal available only inside the selected member menu',()=>{
 const text=fs.readFileSync('pages/group-members/index.wxml','utf8');
 assert.match(text,/<button[^>]*class="member-more pressable"[^>]*catchtap="openMemberActions"/);
 assert.match(text,/<button[^>]*wx:if="\{\{memberActionTarget.canRemove\}\}"[^>]*bindtap="removeSelectedMember"/);
 assert.match(text,/bindtap="openMemberCheckins"/);
});
test('member menu opens for its selected row and viewing check-ins closes it without removal',async()=>{
 const p=await page();p.openMemberActions(event('member'));
 assert.equal(p.data.showMemberActions,true);assert.equal(p.data.memberActionTarget.userId,'member');
 assert.equal(p.data.memberActionTarget.canRemove,true);assert.deepEqual(navigations,[]);
 p.viewSelectedMember();assert.equal(p.data.showMemberActions,false);assert.equal(p.data.memberActionTarget,null);
 assert.equal(navigations.length,1);assert.match(navigations[0],/userId=member/);assert.deepEqual(removeCalls,[]);
 p.openMemberActions(event('admin'));assert.equal(p.data.memberActionTarget.canRemove,false);
 p.closeMemberActions();assert.equal(p.data.showMemberActions,false);
});
test('removal from the menu still needs confirmation and uses the same protected operation',async()=>{
 const p=await page();p.openMemberActions(event('member'));const action=p.removeSelectedMember();
 assert.equal(p.data.showMemberActions,false);assert.equal(modals.length,1);assert.deepEqual(removeCalls,[]);
 confirm.resolve({confirm:true});await action;assert.deepEqual(removeCalls,[['g','member']]);
});
test('hidden or stale account member menus cannot retain a target or bypass permissions',async()=>{
 const p=await page();p.openMemberActions(event('member'));p.onHide();
 assert.equal(p.data.showMemberActions,false);assert.equal(p.data.memberActionTarget,null);
 await p.removeSelectedMember();assert.deepEqual(removeCalls,[]);
 authStore.setSession('other-access','other-refresh',{id:'other',status:'ACTIVE'});
 p.openMemberActions(event('member'));assert.equal(p.data.showMemberActions,false);
});
const roleEvent=action=>({currentTarget:{dataset:{action}}});
test('only owners can change other active member and admin roles',async()=>{
 const p=await page();
 assert.deepEqual(p.data.items.filter(row=>row.canChangeRole).map(row=>row.userId),['admin','member']);
 group.myRole='ADMIN';await p.reload();
 assert.ok(!p.data.items.some(row=>row.canChangeRole));
 p.openMemberActions(event('member'));await p.changeSelectedRole(roleEvent('transfer'));
 assert.equal(modals.length,0);
});
for(const [method,target,role] of [['promoteAdmin','member','ADMIN'],['demoteAdmin','admin','MEMBER'],['transferOwner','admin','OWNER'],['transferOwner','member','OWNER']]){
 test(method+' for '+target+' requires confirmation and refreshes roles',async()=>{
  const calls=[];
  groupService[method]=async(id,userId)=>{
   calls.push([id,userId]);rows.find(row=>row.userId===userId).role=role;
   if(role==='OWNER'){group.myRole='MEMBER';rows[0].role='MEMBER';return {ownerId:userId};}
   return {role};
  };
  const p=await page();p.openMemberActions(event(target));
  const pending=p.changeSelectedRole(roleEvent(role==='OWNER'?'transfer':'admin'));
  assert.deepEqual(calls,[]);assert.ok(modals[0].content.includes(target));
  confirm.resolve({confirm:true});await pending;
  assert.deepEqual(calls,[['g',target]]);
  assert.equal(p.data.items.find(row=>row.userId===target).role,role);
  assert.equal(p.data.canManage,role!=='OWNER');assert.equal(p.data.busy,false);
 });
}
test('cancelled transfer leaves ownership unchanged',async()=>{
 let calls=0;groupService.transferOwner=async()=>{calls++};
 const p=await page();p.openMemberActions(event('member'));
 const pending=p.changeSelectedRole(roleEvent('transfer'));
 confirm.resolve({confirm:false});await pending;
 assert.equal(calls,0);assert.equal(p.data.busy,false);
});
