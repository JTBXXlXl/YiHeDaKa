const { beforeEach, afterEach, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const local = new Map();
const timers = new Set();
global.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }),
  getStorageSync: (k) => local.get(k) || '',
  setStorageSync: (k, v) => local.set(k, v),
  removeStorageSync: (k) => local.delete(k),
  getStorageInfoSync: () => ({ keys: [...local.keys()] }),
  request: () => {
    throw new Error('Unexpected real API request');
  },
  showToast() {},
  stopPullDownRefresh() {},
};
const definitions = [];
global.Page = (value) => definitions.push(value);
const { authStore } = require('../.test-build/stores/auth.js');
const { activityService, defaultRules } = require('../.test-build/services/activities.js');
const { groupService } = require('../.test-build/services/groups.js');
const { completionStatisticsService } = require('../.test-build/services/completion-statistics.js');
const { completionService } = require('../.test-build/services/completion.js');
const { summaryService } = require('../.test-build/services/summary.js');
const { checkinHistoryService } = require('../.test-build/services/checkin-history.js');
const interaction = require('../.test-build/services/checkin-interactions.js');
const media = require('../.test-build/services/profile-media.js');
const { checkinRecordStore } = require('../.test-build/services/checkins.js');
require('../.test-build/feature-pages/activity-detail/index.js');
require('../.test-build/feature-pages/checkin-detail/index.js');
require('../.test-build/pages/completion-stats/index.js');
require('../.test-build/feature-pages/summary/index.js');
const originalIntervals = [global.setInterval, global.clearInterval];
const originals = {
  preview: media.resolvePreviewUrl,
  avatars: interaction.resolveInteractionAvatars,
};
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
const tick = () => new Promise((resolve) => setImmediate(resolve));
function page(index) {
  return {
    ...definitions[index],
    data: structuredClone(definitions[index].data),
    setData(patch) {
      Object.assign(this.data, patch);
    },
  };
}
function activity(status = 'PUBLISHED', title = '当前活动') {
  return {
    id: 'activity',
    type: 'CHECKIN',
    status,
    title,
    timezone: 'Asia/Shanghai',
    capabilities: { canManage: true, canSubmit: status === 'PUBLISHED' },
    ownerId: 'A',
    rules: defaultRules('CHECKIN'),
  };
}
function history(title = '当前记录') {
  return {
    id: 'record',
    activityId: 'activity',
    userId: 'A',
    personalReading: true,
    status: 'VALID',
    submittedAt: new Date().toISOString(),
    targetDate: '2026-12-21',
    version: { id: title, title, contentText: title, files: [], changeType: 'SUBMIT' },
  };
}
function stats(label) {
  return {
    items: [],
    page: 1,
    pageSize: 50,
    total: 0,
    completionConfigured: true,
    totals: { memberCount: label },
  };
}


function detailPage() {
  const p = page(0);
  p.data.id = 'activity';
  p.ensureRemindersEnabled = async () => {};
  p.loadCompletion = async () => {};
  p.loadFeed = async () => {};
  p.stopFeedPlayback = () => {};
  return p;
}
function checkinPage() {
  const p = page(1);
  p.data.id = 'record';
  p.loadInteractions = async () => {};
  p.fillPreviews = async () => {};
  return p;
}
function statPage() {
  const p = page(2);
  Object.assign(p.data, { groupId: 'group', canView: true, from: '2026-12-01', to: '2026-12-21' });
  return p;
}
function summaryPage() {
  const p = page(3);
  Object.assign(p.data, {
    scopeId: 'activity',
    tab: 'members',
    from: '2026-12-01',
    to: '2026-12-21',
  });
  return p;
}


describe('P1-05 page request ownership and lifecycle', { concurrency: false }, () => {
  beforeEach(() => {
    authStore.clearSession();
    authStore.setSession('A-token', 'A-refresh', { id: 'A', status: 'ACTIVE' });
    timers.clear();
    global.setInterval = () => {
      const timer = {};
      timers.add(timer);
      return timer;
    };
    global.clearInterval = (t) => timers.delete(t);
    media.resolvePreviewUrl = async () => media.COVER_PLACEHOLDER;
    interaction.resolveInteractionAvatars = async (items) => items;
    activityService.get = async () => activity();
    groupService.get = async () => ({ myRole: 'OWNER' });
  });
  afterEach(() => {
    [global.setInterval, global.clearInterval] = originalIntervals;
    media.resolvePreviewUrl = originals.preview;
    interaction.resolveInteractionAvatars = originals.avatars;
    timers.clear();
  });

  it('activity detail accepts only the most recent same-ID load', async () => {
    const p = detailPage(),
      a = deferred(),
      b = deferred();
    let n = 0;
    activityService.get = () => (++n === 1 ? a.promise : b.promise);
    const first = p.load(),
      second = p.load();
    b.resolve(activity('ARCHIVED', '新状态'));
    await second;
    a.resolve(activity('PUBLISHED', '旧状态'));
    await first;
    assert.equal(p.data.activity.status, 'ARCHIVED');
    assert.equal(p.data.activity.title, '新状态');
  });
  it('an old activity error cannot erase a newer successful view', async () => {
    const p = detailPage(),
      a = deferred(),
      b = deferred();
    let n = 0;
    activityService.get = () => (++n === 1 ? a.promise : b.promise);
    const first = p.load(),
      second = p.load();
    b.resolve(activity());
    await second;
    a.reject(new Error('old failure'));
    await first;
    assert.equal(p.data.error, '');
  });
  it('activity unload suppresses late state and follow-up effects', async () => {
    const p = detailPage(),
      a = deferred();
    let effects = 0;
    p.ensureRemindersEnabled = async () => {
      effects++;
    };
    activityService.get = () => a.promise;
    const loading = p.load();
    p.onUnload();
    a.resolve(activity());
    await loading;
    assert.equal(effects, 0);
    assert.equal(p.data.activity.title, undefined);
  });
  it('activity transitions recompute all publication-dependent capabilities immediately', async () => {
    const p = detailPage();
    Object.assign(p.data, {
      activity: activity(),
      canEditInteraction: true,
      canReviewReports: true,
      showSubscribeReminder: true,
      canEditReminders: true,
      canNudge: true,
    });
    activityService.transition = async () => activity('ENDED');
    await p.transition('end');
    assert.equal(p.data.canEditInteraction, false);
    assert.equal(p.data.canReviewReports, false);
    assert.equal(p.data.showSubscribeReminder, false);
    assert.equal(p.data.canEditReminders, false);
  });
  it('a pre-transition read cannot revive the published state', async () => {
    const p = detailPage(),
      a = deferred();
    activityService.get = () => a.promise;
    const loading = p.load();
    activityService.transition = async () => activity('ENDED');
    await p.transition('end');
    a.resolve(activity());
    await loading;
    assert.equal(p.data.activity.status, 'ENDED');
  });
  it('checkin detail ignores old content in both UI and local cache', async () => {
    const p = checkinPage(),
      a = deferred(),
      b = deferred();
    let n = 0;
    checkinHistoryService.detail = () => (++n === 1 ? a.promise : b.promise);
    const first = p.load(),
      second = p.load();
    b.resolve(history('新版'));
    await second;
    a.resolve(history('旧版'));
    await first;
    assert.equal(p.data.diaryTitle, '新版');
    assert.equal(checkinRecordStore.load('record').title, '新版');
  });
  it('a checkin response after unload cannot create a cache record', async () => {
    const p = checkinPage(),
      a = deferred();
    checkinHistoryService.detail = () => a.promise;
    const loading = p.load();
    p.onUnload();
    a.resolve(history());
    await loading;
    assert.equal(checkinRecordStore.load('record'), null);
  });
  it('review paging keeps the latest reset and a zero total', async () => {
    const p = page(1);
    Object.assign(p.data, {
      id: 'record',
      canInteract: true,
      interactionTab: 'review',
      reviewCount: 9,
    });
    p.fillInteractionPreviews = async () => {};
    const a = deferred(),
      b = deferred();
    let n = 0;
    interaction.checkinInteractionService.listReviews = () => (++n === 1 ? a.promise : b.promise);
    const first = p.loadReviews(true),
      second = p.loadReviews(true);
    b.resolve({ items: [], page: 1, total: 0 });
    await second;
    a.resolve({ items: [], page: 1, total: 8 });
    await first;
    assert.equal(p.data.reviewCount, 0);
  });
  it('a changed statistics filter is queried even while a previous request is pending', async () => {
    const p = statPage(),
      a = deferred(),
      b = deferred();
    let n = 0;
    completionStatisticsService.query = () => (++n === 1 ? a.promise : b.promise);
    const first = p.query(1);
    p.data.periodType = 'DAY';
    const second = p.query(1);
    assert.equal(n, 2);
    b.resolve(stats(2));
    await second;
    a.resolve(stats(1));
    await first;
    assert.equal(p.data.totals.memberCount, '2');
  });
  it('old statistics finally does not release the new request spinner', async () => {
    const p = statPage(),
      a = deferred(),
      b = deferred();
    let n = 0;
    completionStatisticsService.query = () => (++n === 1 ? a.promise : b.promise);
    const first = p.query(1);
    p.data.memberId = 'member-B';
    const second = p.query(1);
    a.resolve(stats(1));
    await first;
    assert.equal(p.data.querying, true);
    b.resolve(stats(2));
    await second;
    assert.equal(p.data.querying, false);
  });
  it('statistics unload drops its late result', async () => {
    const p = statPage(),
      a = deferred();
    completionStatisticsService.query = () => a.promise;
    const loading = p.query(1);
    p.onUnload();
    a.resolve(stats(1));
    await loading;
    assert.equal(p.data.totals, null);
  });
  it('summary latest filter response wins over a prior range', async () => {
    const p = summaryPage(),
      a = deferred(),
      b = deferred();
    let n = 0;
    summaryService.byMember = () => (++n === 1 ? a.promise : b.promise);
    const first = p.reload();
    p.data.incompleteOnly = true;
    const second = p.reload();
    b.resolve({ items: [{ userId: 'new', completionRate: 1 }], page: 1, pageSize: 20, total: 1 });
    await second;
    a.resolve({ items: [{ userId: 'old', completionRate: 0 }], page: 1, pageSize: 20, total: 1 });
    await first;
    assert.equal(p.data.memberItems[0].userId, 'new');
  });
  it('summary late append cannot mix with a fresh filter reset', async () => {
    const p = summaryPage(),
      a = deferred(),
      b = deferred();
    Object.assign(p.data, { memberHasMore: true, memberItems: [{ userId: 'original' }] });
    let n = 0;
    summaryService.byMember = () => (++n === 1 ? a.promise : b.promise);
    const more = p.loadMoreMembers();
    p.data.memberSortIndex = 1;
    const refresh = p.reload();
    b.resolve({ items: [{ userId: 'fresh', completionRate: 1 }], page: 1, pageSize: 20, total: 1 });
    await refresh;
    a.resolve({
      items: [{ userId: 'old-page2', completionRate: 1 }],
      page: 2,
      pageSize: 20,
      total: 21,
    });
    await more;
    assert.deepEqual(
      p.data.memberItems.map((x) => x.userId),
      ['fresh'],
    );
  });
  it('summary unload discards its pending response', async () => {
    const p = summaryPage(),
      a = deferred();
    summaryService.byMember = () => a.promise;
    const loading = p.reload();
    p.onUnload();
    a.resolve({ items: [{ userId: 'old' }], page: 1, pageSize: 20, total: 1 });
    await loading;
    assert.deepEqual(p.data.memberItems, []);
  });
  
  
  
  
  it('a session change discards a queued summary response', async () => {
    const p = summaryPage(),
      a = deferred();
    summaryService.byMember = () => a.promise;
    const loading = p.reload();
    authStore.setSession('B-token', 'B-refresh', { id: 'B', status: 'ACTIVE' });
    a.resolve({ items: [{ userId: 'A-private' }], page: 1, pageSize: 20, total: 1 });
    await loading;
    assert.deepEqual(p.data.memberItems, []);
  });
  it('a route ID change discards a response without loading another route from that continuation', async () => {
    const p = checkinPage(),
      a = deferred();
    let followups = 0;
    p.loadInteractions = async () => {
      followups++;
    };
    checkinHistoryService.detail = () => a.promise;
    const loading = p.load();
    p.data.id = 'different-record';
    a.resolve(history());
    await loading;
    assert.equal(p.data.detail, null);
    assert.equal(followups, 0);
  });
  it('editing range dates releases the old query busy flag and rejects its result', async () => {
    const p = statPage(),
      a = deferred();
    completionStatisticsService.query = () => a.promise;
    const loading = p.query(1);
    p.onFrom({ detail: { value: '2026-12-02' } });
    assert.equal(p.data.querying, false);
    a.resolve(stats(1));
    await loading;
    assert.equal(p.data.totals, null);
  });
  it('summary text does not return under a newly selected text date', async () => {
    const p = summaryPage(),
      a = deferred();
    p.data.tab = 'text';
    summaryService.text = () => a.promise;
    const loading = p.generateText();
    p.onTextDate({ detail: { value: '2026-12-20' } });
    a.resolve({ text: '旧日期名单', incompleteCount: 1, omittedCount: 0 });
    await loading;
    assert.equal(p.data.textResult, '');
    assert.equal(p.data.busy, false);
  });
  
  
  it('a same-file preview from an old record version cannot replace the new preview', async () => {
    const p = checkinPage(),
      a = deferred();
    p.fillPreviews = definitions[1].fillPreviews;
    p.data.detail = { version: { id: 'old' } };
    p.data.files = [{ id: 'file', isImage: true, previewUrl: '' }];
    media.resolvePreviewUrl = () => a.promise;
    const loading = p.fillPreviews(p.data.files);
    p.data.detail = { version: { id: 'new' } };
    p.data.files = [{ id: 'file', isImage: true, previewUrl: 'new-preview' }];
    a.resolve('old-preview');
    await loading;
    assert.equal(p.data.files[0].previewUrl, 'new-preview');
  });
  it('an old completion badge cannot reappear after archiving', async () => {
    const p = detailPage(),
      a = deferred();
    p.loadCompletion = definitions[0].loadCompletion;
    p.data.activity = activity();
    completionService.activity = () => a.promise;
    const loading = p.loadCompletion();
    activityService.transition = async () => activity('ARCHIVED');
    await p.transition('archive');
    a.resolve({ state: 'COMPLETED', businessDate: '2026-12-21' });
    await loading;
    assert.equal(p.data.showCompletion, false);
  });
  it('checkin read failure clears every stale management capability', async () => {
    const p = checkinPage();
    Object.assign(p.data, {
      canEdit: true,
      canDelete: true,
      canVoid: true,
      canRestore: true,
      canModerate: true,
      canInteract: true,
      canCompose: true,
    });
    checkinHistoryService.detail = async () => {
      throw new Error('not accessible');
    };
    await p.load();
    for (const key of [
      'canEdit',
      'canDelete',
      'canVoid',
      'canRestore',
      'canModerate',
      'canInteract',
      'canCompose',
    ])
      assert.equal(p.data[key], false, key);
  });
  it('summary old finally cannot stop a new query loading indicator', async () => {
    const p = summaryPage(),
      a = deferred(),
      b = deferred();
    let n = 0;
    summaryService.byMember = () => (++n === 1 ? a.promise : b.promise);
    const first = p.reload();
    p.data.incompleteOnly = true;
    const second = p.reload();
    a.resolve({ items: [], page: 1, pageSize: 20, total: 0 });
    await first;
    assert.equal(p.data.loading, true);
    b.resolve({ items: [], page: 1, pageSize: 20, total: 0 });
    await second;
    assert.equal(p.data.loading, false);
  });
  
  
  it('a delayed interaction-switch response cannot revive a task ended meanwhile', async () => {
    const p = detailPage();
    Object.assign(p.data, { activity: activity(), canEditInteraction: true, interactionEnabled: true });
    const pending = deferred();
    activityService.update = () => pending.promise;
    const switching = p.onInteractionSwitch({ detail: { value: false } });
    activityService.transition = async () => activity('ENDED');
    await p.transition('end');
    pending.resolve(activity('PUBLISHED'));
    await switching;
    assert.equal(p.data.activity.status, 'ENDED');
    assert.equal(p.data.canEditInteraction, false);
    assert.equal(p.data.interactionSaving, false);
  });
  it('removed data export has no action on active statistics or summary pages', () => {
    assert.equal(statPage().openExport, undefined);
    assert.equal(summaryPage().openExport, undefined);
  });
  it('a deleted record closes interaction editors while preserving the unsent draft', async () => {
    const p = checkinPage();
    Object.assign(p.data, { showComposeSheet: true, showComposeRecorder: true,
      showInteractionSheet: true, composeDraft: '尚未提交的文字' });
    checkinHistoryService.detail = async () => ({ ...history(), status: 'DELETED' });
    await p.load();
    assert.equal(p.data.showComposeSheet, false);
    assert.equal(p.data.showComposeRecorder, false);
    assert.equal(p.data.showInteractionSheet, false);
    assert.equal(p.data.canCompose, false);
    assert.equal(p.data.composeDraft, '尚未提交的文字');
  });
  it('a closed comment channel closes comments but preserves a permitted moderator review', async () => {
    activityService.get = async () => ({ ...activity(), groupId: 'group', interactionEnabled: false });
    checkinHistoryService.detail = async () => ({ ...history(), personalReading: false });
    for (const mode of ['comment', 'review']) {
      const p = checkinPage();
      Object.assign(p.data, { composeMode: mode, showComposeSheet: true });
      await p.load();
      assert.equal(p.data.canCompose, false);
      assert.equal(p.data.canModerate, true);
      assert.equal(p.data.showComposeSheet, mode === 'review');
    }
  });
});
