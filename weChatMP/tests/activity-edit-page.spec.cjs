const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

global.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  getStorageSync: () => '', setStorageSync: () => undefined, removeStorageSync: () => undefined,
  navigateBack: (options) => { global.backCall = options; },
};
global.Page = (definition) => { global.pageDefinition = definition; };

const { activityService, defaultRules } = require('../.test-build/services/activities.js');
const { reminderService } = require('../.test-build/services/reminders.js');
require('../.test-build/pages/activity-create/index.js');

function pageInstance() {
  const page = { ...global.pageDefinition, data: { ...global.pageDefinition.data }, pendingKey: '', existingRules: null };
  page.setData = (patch) => Object.assign(page.data, patch);
  return page;
}

describe('saved draft editor', () => {
  it('blocks submit when the saved draft cannot be loaded', async () => {
    const page = pageInstance();
    page.setData({ editingId: 'a1' });
    activityService.get = async () => { throw new Error('offline'); };
    let writes = 0;
    activityService.update = async () => { writes += 1; };
    await page.loadDraft('a1');
    assert.equal(page.data.editReady, false);
    await page.submit();
    assert.equal(writes, 0);
  });
  it('loads saved values and returns to detail after update', async () => {
    const page = pageInstance();
    page.setData({ editingId: 'a1' });
    activityService.get = async () => ({ id: 'a1', status: 'DRAFT', type: 'CHECKIN', title: '已保存活动', description: '旧说明', timezone: 'Asia/Shanghai', startAt: '2026-11-14T09:00:00+08:00', groupId: null, capabilities: { canManage: true }, rules: defaultRules('CHECKIN') });
    await page.loadDraft('a1');
    assert.equal(page.data.title, '已保存活动');
    assert.equal(page.data.editReady, true);
    assert.match(page.data.startDisplay, /2026-11-14 09:00/);
    let sent;
    activityService.update = async (id, input) => { sent = { id, input }; return { id }; };
    // M15 保存路径会写提醒开关；单测需 stub，避免真实 HTTP 阻断 navigateBack
    reminderService.updateActivitySettings = async () => ({
      systemPushEnabled: false,
      incompleteReminderEnabled: false,
    });
    global.backCall = null;
    await page.submit();
    assert.equal(sent.id, 'a1');
    assert.equal(sent.input.title, '已保存活动');
    assert.equal('type' in sent.input, false);
    assert.equal('groupId' in sent.input, false);
    assert.deepEqual(global.backCall, { delta: 1 });
  });

  it('confirms datetime sheet into start/end fields', () => {
    const page = pageInstance();
    page.openStartDateTime();
    assert.equal(page.data.showPicker, true);
    assert.equal(page.data.pickerMode, 'datetime');
    const dates = page.data.dateTimeRange[0];
    const dateIndex = Math.max(0, dates.indexOf('2026-11-20'));
    page.onPickerChange({ detail: { value: [dateIndex, 14, 30] } });
    page.confirmPicker();
    assert.equal(page.data.showPicker, false);
    assert.equal(page.data.startDate, dates[dateIndex]);
    assert.equal(page.data.startTime, '14:30');
    assert.match(page.data.startDisplay, /14:30$/);

    page.openEndDateTime();
    page.onPickerChange({ detail: { value: [dateIndex, 18, 0] } });
    page.confirmPicker();
    assert.equal(page.data.endDate, dates[dateIndex]);
    assert.equal(page.data.endTime, '18:00');
  });

  it('builds CUSTOM with customDates and DAILY without date lists', () => {
    const page = pageInstance();
    page.setData({
      periodMode: 'once',
      onceDate: '2026-11-16',
      startDate: '2026-11-16',
      customFreq: 'DAILY',
    });
    const onceRules = defaultRules('SIGNIN');
    page.buildFrequencyRules(onceRules);
    assert.equal(onceRules.frequencyType, 'CUSTOM');
    assert.deepEqual(onceRules.customDates, ['2026-11-16']);

    page.setData({ periodMode: 'custom', customFreq: 'DAILY' });
    const dailyRules = defaultRules('SIGNIN');
    dailyRules.customDates = ['2026-01-01'];
    page.buildFrequencyRules(dailyRules);
    assert.equal(dailyRules.frequencyType, 'DAILY');
    assert.equal(dailyRules.customDates, undefined);
  });
});
