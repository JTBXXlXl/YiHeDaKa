const { it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const modulePath = require.resolve('../.test-build/utils/onboarding.js');
const storage = new Map();
let tour;
let navigation;
function reload() {
  delete require.cache[modulePath];
  tour = require(modulePath);
}
beforeEach(() => {
  storage.clear();
  global.wx = {
    getStorageSync: key => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, value),
    navigateTo: options => { navigation = options; }, showToast() {},
  };
  reload();
});

it('starts only for visitors, and never resets after completion or skipping, even after login/logout and restart', () => {
  tour.startVisitorTour(true);
  assert.equal(tour.readTour(), undefined);
  for (const status of ['COMPLETED', 'DISMISSED']) {
    storage.clear(); reload();
    tour.startVisitorTour(false);
    assert.deepEqual(tour.readTour(), { status: 'ACTIVE', step: 0 });
    tour.finishTour(status);
    reload();
    tour.resetOnboardingPromptSession();
    tour.startVisitorTour(true);
    tour.startVisitorTour(false);
    assert.equal(tour.readTour().status, status);
  }
});

it('advances only after successful navigation, and ignores duplicate/stale advances', () => {
  tour.startVisitorTour(false);
  let released = 0;
  tour.navigateTour('/pages/group-search/index', 0, () => released++);
  assert.equal(tour.readTour().step, 0);
  navigation.fail();
  assert.equal(released, 1);
  assert.equal(tour.readTour().step, 0);
  tour.navigateTour('/pages/group-search/index', 0, () => released++);
  navigation.success();
  tour.advanceTour(0);
  assert.equal(tour.readTour().step, 1);
  tour.advanceTour(1);
  tour.advanceTour(2);
  reload();
  assert.deepEqual(tour.readTour(), { status: 'ACTIVE', step: 3 });
  let page;
  global.Page = config => { page = config; };
  wx.pageScrollTo = () => {};
  wx.navigateBack = () => {};
  const guide = require.resolve('../.test-build/pages/onboarding-guide/index.js');
  delete require.cache[guide];
  require(guide);
  page.setData = patch => Object.assign(page.data, patch);
  page.onLoad({ visitor: '1', practice: '1' });
  for (let n = 4; n <= 7; n++) {
    assert.equal(page.data.offset + page.data.stepIndex, n);
    assert.equal(page.data.total, 7);
    page.onNext();
  }
  assert.equal(page.data.completed, true);
  page.onNext();
  reload();
  assert.equal(tour.readTour().status, 'COMPLETED');
});

it('supports native back navigation and invalidates all visible overlays on skip', () => {
  tour.startVisitorTour(false);
  tour.advanceTour(0); tour.advanceTour(1);
  tour.returnToTourStep(1);
  assert.equal(tour.readTour().step, 1);
  tour.startVisitorTour(false);
  assert.equal(tour.readTour().step, 0);
  let notifications = 0;
  const unsubscribe = tour.subscribeTour(() => notifications++);
  tour.finishTour('DISMISSED');
  assert.equal(notifications, 1);
  unsubscribe();
  tour.advanceTour(0);
  assert.equal(notifications, 1);
  assert.equal(tour.readTour().status, 'DISMISSED');
});

it('remembers terminal state in memory if storage writes fail', () => {
  wx.setStorageSync = () => { throw new Error('storage full'); };
  tour.startVisitorTour(false);
  tour.finishTour('DISMISSED');
  tour.startVisitorTour(false);
  assert.equal(tour.readTour().status, 'DISMISSED');
});

it('fits measured cards on narrow and wide screens and keeps them away from the target', () => {
  for (const width of [320, 375, 430]) {
    for (const rect of [
      { left: width - 110, top: 32, width: 32, height: 32 },
      { left: 20, top: 350, width: width - 40, height: 100 },
      { left: 20, top: 540, width: 90, height: 48 },
    ]) {
      const layout = tour.tourLayout(rect, width, 667, 250);
      assert.ok(layout.cardLeft >= 16);
      assert.ok(layout.cardLeft + layout.cardWidth <= width - 16);
      assert.ok(layout.cardTop >= 16);
      assert.ok(layout.cardTop + 250 < 667);
      assert.ok(layout.below ? layout.cardTop >= layout.top + layout.height + 12
        : layout.cardTop + 250 <= layout.top - 12);
    }
  }
});

it('uses only public browsing targets and has no login, join, plan or checkin actions', () => {
  assert.deepEqual(tour.TOUR_STEPS.map(step => step.page), ['circles', 'search', 'detail']);
  assert.doesNotMatch(tour.TOUR_STEPS.map(step => step.selector).join(' '), /login|join|plan|checkin/);
});

function component(pageKey, extra = {}) {
  let definition;
  global.Component = options => { definition = options; };
  const componentPath = require.resolve('../.test-build/components/visitor-tour/index.js');
  delete require.cache[componentPath];
  require(componentPath);
  const pending = [];
  wx.nextTick = fn => pending.push(fn);
  wx.getWindowInfo = () => ({ windowWidth: 375, windowHeight: 667 });
  const query = value => ({
    select() { return this; }, boundingClientRect() { return this; },
    exec(fn) { pending.push(() => fn([value])); },
  });
  wx.createSelectorQuery = () => query({ left: 250, top: 40, width: 44, height: 44 });
  const instance = {
    properties: { pageKey, ready: true, fallback: false, ...extra },
    data: structuredClone(definition.data), ...definition.methods,
    setData(patch, done) { Object.assign(this.data, patch); done?.(); },
    createSelectorQuery: () => query({ height: 220 }),
    triggerEvent() {},
  };
  const flush = () => { while (pending.length) pending.shift()(); };
  definition.lifetimes.attached.call(instance);
  return { instance, definition, flush };
}

it('renders with the actual initial theme, advances from target taps, and blocks duplicate taps', () => {
  tour.startVisitorTour(false);
  const { instance, definition, flush } = component('circles');
  flush();
  assert.equal(instance.data.visible, true);
  assert.equal(instance.data.fallbackMode, false);
  assert.match(instance.data.colors, /--tour-strong:#55452B/);
  let taps = 0;
  instance.triggerEvent = (name, detail) => { taps++; assert.equal(name, 'target'); assert.equal(detail.step, 0); };
  instance.onTarget(); instance.onTarget();
  assert.equal(taps, 1);
  instance.release(); instance.onTarget();
  assert.equal(taps, 2);
  definition.lifetimes.detached.call(instance);
});

it('offers a dismissible fallback for empty data and suppresses overlays on unrelated pages', () => {
  tour.startVisitorTour(false); tour.advanceTour(0);
  const { instance, definition, flush } = component('search', { fallback: true });
  flush();
  assert.equal(instance.data.fallbackMode, true);
  assert.equal(instance.data.visible, true);
  instance.onPractice();
  assert.equal(navigation.url, tour.TOUR_PRACTICE_URL);
  navigation.fail();
  assert.equal(instance.data.busy, false);
  instance.onSkip(); flush();
  assert.equal(instance.data.visible, false);
  assert.equal(tour.readTour().status, 'DISMISSED');
  definition.lifetimes.detached.call(instance);
});

it('discards pending measurements when hidden or skipped, so stale callbacks cannot reopen overlays', () => {
  tour.startVisitorTour(false);
  const { instance, definition, flush } = component('circles');
  definition.pageLifetimes.hide.call(instance);
  flush();
  assert.equal(instance.data.visible, false);
  definition.pageLifetimes.show.call(instance);
  instance.onSkip();
  flush();
  assert.equal(instance.data.visible, false);
  definition.pageLifetimes.show.call(instance);
  flush();
  assert.equal(instance.data.visible, false);
  definition.lifetimes.detached.call(instance);
});

it('connects each highlighted action to its real public page with encoded IDs', () => {
  for (const [name, step, expected] of [
    ['circles', 0, '/pages/group-search/index'],
    ['group-search', 1, '/pages/group-detail/index?id=circle%2Fone'],
    ['group-detail', 2, '/pages/completion-leaderboard/index?groupId=circle%2Fone&tour=1'],
  ]) {
    storage.clear(); reload(); tour.startVisitorTour(false);
    for (let i = 0; i < step; i++) tour.advanceTour(i);
    let definition;
    global.Page = value => { definition = value; };
    const file = require.resolve(`../.test-build/pages/${name}/index.js`);
    delete require.cache[file];
    require(file);
    definition.onTourTarget.call({ data: { id: 'circle/one', items: [{ id: 'circle/one' }], canViewLeaderboard: true } });
    assert.equal(navigation.url, expected);
    assert.equal(tour.readTour().step, step);
    navigation.success();
    assert.equal(tour.readTour().step, step + 1);
  }
});
