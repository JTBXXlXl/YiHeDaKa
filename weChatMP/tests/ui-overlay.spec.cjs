const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const ui = require('../.test-build/utils/ui-overlay.js');
const releases = [];
function host(id = 'page-a') {
  let view;
  releases.push(ui.registerOverlayHost(id, next => { view = next; }));
  return () => view;
}
afterEach(() => { while (releases.length) releases.pop()(); ui.hideToast(); ui.hideLoading(); });

test('custom editable dialog preserves exact input and settles callbacks once', async () => {
  const view = host(); const events = [];
  const pending = ui.showModal({ title: '填写原因', editable: true, content: '原文', success: r => events.push(['success', r]), complete: r => events.push(['complete', r]) });
  const id = view().dialog.id;
  assert.equal(view().dialog.inputValue, '原文');
  const content = '  长文本🙂\n' + '字'.repeat(201);
  ui.updateDialogInput(id, content); ui.resolveDialog(id, true); ui.resolveDialog(id, true);
  assert.deepEqual(await pending, { confirm: true, cancel: false, content, errMsg: 'showModal:ok' });
  assert.equal(events.length, 2); assert.equal(events[0][0], 'success'); assert.equal(events[1][0], 'complete');
  assert.equal(view().dialog, null);
});
test('cancel uses the existing success-cancel contract and stale events cannot dismiss the next dialog', async () => {
  const view = host(); const a = ui.showModal({ title: 'a' }); const first = view().dialog.id;
  const b = ui.showModal({ title: 'b' }); ui.cancelOverlay(first);
  assert.equal((await a).cancel, true); assert.equal(view().dialog.title, 'b');
  ui.cancelOverlay(first); assert.equal(view().dialog.title, 'b');
  ui.resolveDialog(view().dialog.id, true); assert.equal((await b).confirm, true);
});
test('nested business callbacks preserve FIFO order without dropping queued requests', async () => {
  const view = host(); let nested;
  const a = ui.showModal({ title: 'a', success: () => { nested = ui.showModal({ title: 'c' }); } });
  const b = ui.showModal({ title: 'b' }); ui.resolveDialog(view().dialog.id, true); await a;
  assert.equal(view().dialog.title, 'b'); ui.resolveDialog(view().dialog.id, true); await b;
  assert.equal(view().dialog.title, 'c'); ui.resolveDialog(view().dialog.id, true); await nested;
});
test('action sheet returns the original zero-based index and rejects cancelled selections', async () => {
  const view = host(); const calls = [];
  const a = ui.showActionSheet({ itemList: ['第一项', '第二项'], success: r => calls.push(r.tapIndex) });
  const id = view().actions.id; ui.resolveActions(id, -1); ui.resolveActions(id, 2); assert.equal(view().actions.id, id);
  ui.resolveActions(id, 1); assert.deepEqual(await a, { tapIndex: 1, errMsg: 'showActionSheet:ok' }); assert.deepEqual(calls, [1]);
  const b = ui.showActionSheet({ itemList: ['举报'], fail: e => calls.push(e.errMsg), complete: e => calls.push(e.errMsg) });
  ui.cancelOverlay(view().actions.id);
  await assert.rejects(b, { errMsg: 'showActionSheet:fail cancel' });
  assert.deepEqual(calls.slice(1), ['showActionSheet:fail cancel', 'showActionSheet:fail cancel']);
});
test('page hide cancels active and queued page-owned dialogs with their own editable content', async () => {
  const view = host(); const a = ui.showModal({ editable: true, content: 'A' }); ui.updateDialogInput(view().dialog.id, 'edited A');
  const b = ui.showModal({ editable: true, content: 'B' }); ui.showLoading({ title: '保存中', mask: true }); ui.showToast({ title: '提示' });
  ui.deactivateOverlayHost('page-a'); assert.equal((await a).content, 'edited A'); assert.equal((await b).content, 'B');
  assert.deepEqual(view(), ui.emptyOverlayView()); const second = host('page-b'); assert.deepEqual(second(), ui.emptyOverlayView());
});
test('request made before host attachment appears once a visible page is ready', async () => {
  const pending = ui.showModal({ title: '登录确认' }); const view = host(); assert.equal(view().dialog.title, '登录确认');
  ui.resolveDialog(view().dialog.id, true); await pending;
});
test('callback exceptions still complete the old request and advance the next dialog', async () => {
  const view = host(); let complete = false;
  const a = ui.showModal({ success: () => { throw Error('callback'); }, complete: () => { complete = true; } });
  const b = ui.showModal({ title: 'next' }); assert.throws(() => ui.resolveDialog(view().dialog.id, true), /callback/);
  await a; assert.equal(complete, true); assert.equal(view().dialog.title, 'next'); ui.cancelOverlay(view().dialog.id); await b;
});
test('toast expires and loading mask is removed explicitly without changing dialog state', async () => {
  const view = host(); const pending = ui.showModal({ title: '确认' }); const id = view().dialog.id;
  await ui.showLoading({ title: '上传中', mask: true }); assert.deepEqual(view().loading, { title: '上传中', mask: true });
  await ui.showToast({ title: '完成', icon: 'none', duration: 5 }); assert.equal(view().toast.title, '完成');
  await new Promise(resolve => setTimeout(resolve, 15)); assert.equal(view().toast, null);
  await ui.hideLoading(); assert.equal(view().loading, null); assert.equal(view().dialog.id, id); ui.cancelOverlay(id); await pending;
});
test('back dismisses a custom picker without confirming, and a modal above it takes priority', async () => {
  const view = host(); let closes = 0;
  const release = ui.registerOverlayBackHandler('page-a', () => { closes++; }); const pickerId = view().backId;
  const dialog = ui.showModal({ title: '确认' }); ui.cancelOverlay(pickerId); assert.equal(closes, 0);
  ui.cancelOverlay(view().dialog.id); await dialog; assert.equal(closes, 0);
  ui.cancelOverlay(pickerId); ui.cancelOverlay(pickerId); assert.equal(closes, 1); assert.equal(view().backId, null); release();
});
