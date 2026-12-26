const { it } = require('node:test');
const assert = require('node:assert/strict');
global.wx = { getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }), getStorageSync: () => '', setStorageSync() {}, removeStorageSync() {} };
let definition;
global.Page = value => { definition = value; };
require('../.test-build/feature-pages/checkin-detail/index.js');
function page(overrides = {}) {
  const p = { ...definition, data: { ...definition.data, id: 'checkin-mode-test', composeMode: 'comment', composeDraft: '保留草稿', composeAttachmentIds: ['file-1'], ...overrides } };
  p.setData = patch => Object.assign(p.data, patch);
  return p;
}
const event = mode => ({ currentTarget: { dataset: { mode } } });
it('owner can select review and comment while preserving draft and attachments', () => {
  const p = page({ canModerate: true, canCompose: true });
  p.onComposeMode(event('review'));
  assert.equal(p.data.composeMode, 'review');
  assert.equal(p.data.composeDraft, '保留草稿');
  assert.deepEqual(p.data.composeAttachmentIds, ['file-1']);
  p.onComposeMode(event('comment'));
  assert.equal(p.data.composeMode, 'comment');
});
it('member cannot select review', () => {
  const p = page({ canModerate: false, canCompose: true });
  p.onComposeMode(event('review'));
  assert.equal(p.data.composeMode, 'comment');
});
it('closed comments and replies cannot switch type', () => {
  const p = page({ canModerate: true, canCompose: false, composeMode: 'review' });
  p.onComposeMode(event('comment'));
  assert.equal(p.data.composeMode, 'review');
  const reply = page({ canModerate: true, canCompose: true, replyToId: 'parent' });
  reply.onComposeMode(event('review'));
  assert.equal(reply.data.composeMode, 'comment');
});
it('merges comments and reviews chronologically while preserving replies and distinct IDs', () => {
  const p = page({
    commentThreads: [{ id: 'same', createdAt: '2026-12-23T10:00:00Z', visibleReplies: [{ id: 'reply' }] }],
    reviews: [{ id: 'same', createdAt: '2026-12-23T11:00:00Z' }],
  });
  p.syncListHasItems();
  assert.equal(p.data.interactionItems.length, 2);
  assert.equal(p.data.interactionItems[0].isReview, true);
  assert.notEqual(p.data.interactionItems[0].interactionKey, p.data.interactionItems[1].interactionKey);
  assert.equal(p.data.interactionItems[1].visibleReplies[0].id, 'reply');
  assert.equal(p.data.listHasItems, true);
});
it('merged list clears correctly when both record types are empty', () => {
  const p = page({ commentThreads: [], reviews: [] });
  p.syncListHasItems();
  assert.deepEqual(p.data.interactionItems, []);
  assert.equal(p.data.listHasItems, false);
});
it('expired records cannot open edit even when deletion remains allowed', () => {
  const p = page({ canEdit: false, canDelete: true, canVoid: false });
  let navigations = 0;
  wx.navigateTo = () => { navigations++; };
  p.goEdit();
  assert.equal(navigations, 0);
  p.data.canEdit = true;
  p.goEdit();
  assert.equal(navigations, 1);
});
