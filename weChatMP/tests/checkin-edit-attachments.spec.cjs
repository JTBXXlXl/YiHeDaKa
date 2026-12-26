const { test } = require('node:test');
const assert = require('node:assert/strict');
const storage = new Map();
global.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }),
  getStorageSync: key => storage.get(key) || '',
  setStorageSync: (key, value) => storage.set(key, value),
  removeStorageSync: key => storage.delete(key),
  getStorageInfoSync: () => ({ keys: [...storage.keys()] }),
};
let definition;
global.Page = value => { definition = value; };
require('../.test-build/feature-pages/checkin-edit/index.js');
function page() {
  return {
    ...definition,
    data: { ...structuredClone(definition.data), diaryTitle: '今日阅读', text: '原文字',
      record: { title: '今日阅读', text: '原文字', fileIds: ['old-image', 'old-audio'] },
      existingFiles: [{ id: 'old-image' }, { id: 'old-audio' }],
      batchId: 'new-batch', canEditForm: true },
    setData(patch) { Object.assign(this.data, patch); },
  };
}
test('adding uploads retains existing attachments and includes the upload batch', () => {
  const p = page();
  p.onAttachmentChange({ detail: { ready: true, uploadedFileIds: ['new-image'] } });
  p.data.newAudioIds = ['new-audio'];
  const { input } = p.buildPayload();
  assert.deepEqual(input.fileIds, ['old-image', 'old-audio', 'new-image', 'new-audio']);
  assert.equal(input.batchId, 'new-batch');
});
test('removing one existing attachment preserves the other and newly added files', () => {
  const p = page();
  p.removeExistingFile({ currentTarget: { dataset: { id: 'old-image' } } });
  p.onAttachmentChange({ detail: { ready: true, uploadedFileIds: ['new-image'] } });
  assert.deepEqual(p.data.existingFiles.map(f => f.id), ['old-audio']);
  assert.deepEqual(p.buildPayload().input.fileIds, ['old-audio', 'new-image']);
  assert.deepEqual(p.data.record.fileIds, ['old-image', 'old-audio']);
});
test('removing all existing attachments submits an empty list without a new batch', () => {
  const p = page();
  for (const id of ['old-image', 'old-audio']) p.removeExistingFile({ currentTarget: { dataset: { id } } });
  const { input, empty } = p.buildPayload();
  assert.deepEqual(input.fileIds, []);
  assert.equal(input.batchId, undefined);
  assert.equal(empty, false);
});
test('clearing the textarea directly clears text while preserving attachments', () => {
  const p = page();
  p.onTextInput({ detail: { value: '' } });
  const { input } = p.buildPayload();
  assert.equal(input.text, null);
  assert.equal(input.fileIds, undefined);
});
test('unchanged content does not create an unnecessary version', () => {
  assert.equal(page().buildPayload().empty, true);
});
test('pending or saving operations prevent removal and unknown IDs are ignored', () => {
  for (const state of [{ busy: true }, { pendingAction: 'EDIT' }, { canEditForm: false }]) {
    const p = page(); Object.assign(p.data, state);
    p.removeExistingFile({ currentTarget: { dataset: { id: 'old-image' } } });
    assert.equal(p.data.existingFiles.length, 2);
    assert.deepEqual(p.data.removedFileIds, []);
  }
  const p = page();
  p.removeExistingFile({ currentTarget: { dataset: { id: 'unknown' } } });
  assert.equal(p.buildPayload().empty, true);
});
