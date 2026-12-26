const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

global.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  getStorageSync: () => '', setStorageSync: () => undefined, removeStorageSync: () => undefined,
  navigateBack: (options) => { global.backCall = options; },
  redirectTo: (options) => { global.detailCall = options; },
};
global.Page = (definition) => { global.pageDefinition = definition; };

const { activityService, defaultRules } = require('../.test-build/services/activities.js');
const { reminderService } = require('../.test-build/services/reminders.js');
require('../.test-build/feature-pages/activity-create/index.js');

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
    assert.equal(page.data.startDate, '2026-11-14');
    assert.equal(page.data.endDate, '2026-11-14');
    assert.equal(page.data.computedDays, 1);
    assert.equal(page.data.dailyStartTime, '09:00');
    let sent;
    activityService.update = async (id, input) => { sent = { id, input }; return { id }; };
    // Stub reminder persistence so the test only verifies saving and detail navigation.
    reminderService.updateActivitySettings = async () => ({
      systemPushEnabled: true,
      incompleteReminderEnabled: true,
    });
    global.backCall = null;
    global.detailCall = null;
    await page.submit();
    assert.equal(sent.id, 'a1');
    assert.equal(sent.input.title, '已保存活动');
    assert.equal('type' in sent.input, false);
    assert.equal('groupId' in sent.input, false);
    assert.equal(global.backCall, null);
    assert.equal(global.detailCall.url, '/feature-pages/activity-detail/index?id=a1');
    assert.equal(typeof global.detailCall.fail, 'function');
  });

  it('confirms time sheet into daily window fields', () => {
    const page = pageInstance();
    page.openDailyStart();
    assert.equal(page.data.showPicker, true);
    assert.equal(page.data.pickerMode, 'time');
    page.onPickerChange({ detail: { value: [9, 30] } });
    page.confirmPicker();
    assert.equal(page.data.showPicker, false);
    assert.equal(page.data.dailyStartTime, '09:30');
    assert.match(page.data.dailyStartDisplay, /09:30/);

    page.openDailyEnd();
    page.onPickerChange({ detail: { value: [18, 0] } });
    page.confirmPicker();
    assert.equal(page.data.dailyEndTime, '18:00');
  });

  it('builds DAILY frequency for date-range activities', () => {
    const page = pageInstance();
    page.setData({
      startDate: '2026-11-16',
      endDate: '2026-11-20',
    });
    const rules = defaultRules('CHECKIN');
    page.buildFrequencyRules(rules);
    assert.equal(rules.frequencyType, 'DAILY');
    assert.equal(rules.customDates, undefined);
    assert.equal(page.syncComputedDays('2026-11-16', '2026-11-20'), 5);
  });
});
