const { beforeEach, afterEach, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const local = new Map();
global.wx = {
  getAccountInfoSync:()=>({miniProgram:{envVersion:'release'}}),
  getStorageSync:key=>local.get(key)||'', setStorageSync:(key,value)=>local.set(key,value), removeStorageSync:key=>local.delete(key),
  request:()=>{throw new Error('Unexpected business API request');}, navigateBack(){}, redirectTo(){},
  getRandomValues:input=>input.success({randomValues:new Uint8Array(input.length).fill(1).buffer}),
};
let definition;
global.Page = value => { definition=value; };
const { activityService,defaultRules } = require('../.test-build/services/activities.js');
const { reminderService } = require('../.test-build/services/reminders.js');
require('../.test-build/feature-pages/activity-create/index.js');
const originalTZ=process.env.TZ;
let writes;
function activity(overrides={}) {
  return { id:'task',type:'CHECKIN',title:'原有标题',description:'说明',status:'DRAFT',
    timezone:'Asia/Shanghai',startAt:'2026-12-01T01:00:00.000Z',endAt:'2026-12-07T16:00:00.000Z',targetCheckinDays:7,
    capabilities:{canManage:true},rules:defaultRules('CHECKIN'),...overrides };
}
async function load(overrides={}) {
  const page={...definition,data:structuredClone(definition.data),existingRules:null,pendingKey:'',overviewSessionByFileId:{},setData(patch){Object.assign(this.data,patch);}};
  page.data.editingId='task';activityService.get=async()=>activity(overrides);await page.loadActivity('task');return page;
}
async function save(page){page.data.title='只改标题';await page.submit();assert.equal(writes.length,1,page.data.error);return writes[0].input;}
function noWindow(input){for(const field of ['targetCheckinDays','timezone','startAt','endAt'])assert.equal(Object.hasOwn(input,field),false,`unexpected ${field}`);}

describe('P1-02 preserve activity edit window', {concurrency:false},()=>{
  beforeEach(()=>{
    process.env.TZ='UTC';writes=[];
    activityService.update=async(id,input)=>{writes.push({id,input:structuredClone(input)});return{id};};
    activityService.create=async(input,key)=>{writes.push({id:'new',input:structuredClone(input),key});return{id:'new'};};
    reminderService.getActivitySettings=async()=>({systemPushEnabled:false,incompleteReminderEnabled:false});
    reminderService.updateActivitySettings=async()=>({systemPushEnabled:false,incompleteReminderEnabled:false});
  });
  afterEach(()=>{if(originalTZ===undefined)delete process.env.TZ;else process.env.TZ=originalTZ;});

  it('a title-only draft update omits all window and timezone fields',async()=>{noWindow(await save(await load()));});
  it('a title-only published update omits the hidden target',async()=>{noWindow(await save(await load({status:'PUBLISHED'})));});
  it('maps an exclusive midnight to the final Shanghai business day',async()=>{
    const page=await load({startAt:'2026-11-30T16:01:00Z'});assert.equal(page.data.startDate,'2026-12-01');assert.equal(page.data.endDate,'2026-12-07');assert.equal(page.data.computedDays,7);
  });
  it('renders Tokyo rather than using the device date near UTC midnight',async()=>{
    process.env.TZ='America/Los_Angeles';const page=await load({timezone:'Asia/Tokyo',startAt:'2026-12-01T00:01:00+09:00',endAt:'2026-12-02T00:00:00+09:00',targetCheckinDays:1});
    assert.equal(page.data.startDate,'2026-12-01');assert.equal(page.data.endDate,'2026-12-01');assert.equal(page.data.computedDays,1);noWindow(await save(page));
  });
  it('uses a western task timezone for the exclusive end date',async()=>{
    const page=await load({timezone:'America/New_York',startAt:'2026-12-01T05:01:00Z',endAt:'2026-12-04T05:00:00Z',targetCheckinDays:3});
    assert.equal(page.data.startDate,'2026-12-01');assert.equal(page.data.endDate,'2026-12-03');assert.equal(page.data.computedDays,3);
  });
  it('retains the last day for a historical non-midnight deadline',async()=>{
    const page=await load({endAt:'2026-12-07T10:00:00Z'});assert.equal(page.data.endDate,'2026-12-07');noWindow(await save(page));
  });
  it('only an actual draft duration change sends target days, never timezone',async()=>{
    const page=await load();page.data.calendarTarget='end';page.data.draftDate='2026-12-08';page.closeCalendar();const input=await save(page);
    assert.equal(input.targetCheckinDays,8);assert.equal(Object.hasOwn(input,'timezone'),false);assert.equal(Object.hasOwn(input,'endAt'),false);
  });
  it('opening and confirming the unchanged calendar does not write target days',async()=>{
    const page=await load();page.openEndDate();page.closeCalendar();noWindow(await save(page));
  });
  it('changing dates and then restoring them does not write target days',async()=>{
    const page=await load();const original=page.data.endDate;page.data.calendarTarget='end';page.data.draftDate='2026-12-09';page.closeCalendar();page.data.draftDate=original;page.closeCalendar();noWindow(await save(page));
  });
  it('shifting a draft range without changing duration does not rewrite the window',async()=>{
    const page=await load();page.setData({startDate:'2026-12-02',endDate:'2026-12-08'});noWindow(await save(page));
  });
  it('a published page cannot submit a hidden target changed by stale local state',async()=>{
    const page=await load({status:'PUBLISHED'});page.setData({startDate:'2026-01-01',endDate:'2026-12-31',computedDays:365});noWindow(await save(page));
  });
  it('does not invent a target or timezone for an unbounded legacy task',async()=>{
    const page=await load({endAt:null,targetCheckinDays:null,timezone:'America/New_York'});noWindow(await save(page));
  });
  it('does not repair inconsistent stored target/window metadata during a title edit',async()=>{
    const page=await load({targetCheckinDays:2});noWindow(await save(page));
  });
  it('keeps the 366-day limit inclusive without counting the exclusive next day',async()=>{
    const page=await load({startAt:'2027-01-01T00:00:00+08:00',endAt:'2028-01-02T00:00:00+08:00',targetCheckinDays:366});
    assert.equal(page.data.endDate,'2028-01-01');assert.equal(page.data.computedDays,366);noWindow(await save(page));
  });
  it('rejects an explicitly changed 367-day draft range without a request',async()=>{
    const page=await load();page.setData({startDate:'2027-01-01',endDate:'2028-01-02'});await page.submit();assert.equal(writes.length,0);assert.match(page.data.error,/1–366/);
  });
  it('fails closed on an explicitly invalid task timezone',async()=>{
    const page=await load({timezone:'Mars/Unknown'});assert.equal(page.data.editReady,false);await page.submit();assert.equal(writes.length,0);
  });
  it('counts date labels independently of daylight saving transitions',async()=>{
    process.env.TZ='America/New_York';const page=await load();assert.equal(page.syncComputedDays('2026-03-07','2026-03-09'),3);assert.equal(page.syncComputedDays('2026-10-31','2026-11-02'),3);
  });
  it('still sends target days and the default task timezone when creating',async()=>{
    const page=await load();page.setData({editingId:'',startDate:'2026-12-01',endDate:'2026-12-03'});await page.submit();assert.equal(writes.length,1,page.data.error);assert.equal(writes[0].input.targetCheckinDays,3);assert.equal(writes[0].input.timezone,'Asia/Shanghai');
  });
});
