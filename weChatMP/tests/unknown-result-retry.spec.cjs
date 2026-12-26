const { beforeEach, describe, it } = require('node:test');
const assert = require('node:assert/strict');

// Only in-memory fakes: an unexpected network request fails the test immediately.
let random = 0;
const local = new Map();
global.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  getStorageSync: (key) => local.get(key) ?? '',
  setStorageSync: (key, value) => local.set(key, value),
  removeStorageSync: (key) => local.delete(key),
  getRandomValues: (options) => options.success({ randomValues: new Uint8Array(options.length).fill(++random).buffer }),
  request: () => { throw new Error('Unexpected network access'); },
  showToast() {}, redirectTo() {},
};
const components = [];
const pages = [];
global.Component = (definition) => components.push(definition);
global.Page = (definition) => pages.push(definition);

const { authStore } = require('../.test-build/stores/auth.js');
const { AppError } = require('../.test-build/services/http.js');
const { runPendingOperation, hasPendingOperation, pendingOperationInput } = require('../.test-build/utils/pending-operation.js');
const { uploadService } = require('../.test-build/services/uploads.js');
const compression = require('../.test-build/utils/media-compress.js');
const binary = require('../.test-build/utils/cos-put.js');
const oss = require('../.test-build/utils/oss-put.js');
const { checkinService, checkinRecordStore } = require('../.test-build/services/checkins.js');
const { checkinInteractionService } = require('../.test-build/services/checkin-interactions.js');
// onSave calls through the module export, so the actual WeChat subscription API is never used.
require('../.test-build/services/reminders.js').harvestSubscribeQuota = async () => undefined;
require('../.test-build/components/attachment-uploader/index.js');
require('../.test-build/components/video-uploader/index.js');
require('../.test-build/feature-pages/checkin-detail/index.js');
require('../.test-build/feature-pages/checkin-edit/index.js');

const timeout = () => new AppError('timeout', 'TIMEOUT');
const tick = () => new Promise((resolve) => setImmediate(resolve));
const session = (status = 'PENDING', mode = 'local') => ({
  id: 'session-1', status, expiresAt: '2999-01-01T00:00:00Z',
  grant: status === 'PENDING' ? { mode, multipart: true, partCount: 1, partSizeBytes: 1024 } : undefined,
});
const completed = { ...session('UPLOADED'), fileId: 'file-1' };

function component(index) {
  const definition = components[index];
  return {
    ...definition.methods, data: structuredClone(definition.data),
    properties: { ...Object.fromEntries(Object.entries(definition.properties).map(([k, v]) => [k, v.value])), activityId: 'activity-1', batchId: 'batch-1' },
    putTasks: {}, pumping: false, putAbort: null,
    setData(patch) { Object.assign(this.data, patch); }, triggerEvent() {},
  };
}
function attachment() {
  const instance = component(0);
  instance.data.batchId = 'batch-1';
  instance.data.items = [{ localId: 'item-1', tempPath: '/image.jpg', originalName: 'image.jpg', mimeType: 'image/jpeg', category: 'IMAGE', sizeBytes: 100, status: 'queued', sessionId: '', fileId: '', idempotencyKey: '' }];
  return instance;
}
function video() {
  const instance = component(1);
  Object.assign(instance.data.item, { localId: 'video-1', tempPath: '/video.mp4', originalName: 'video.mp4', mimeType: 'video/mp4', sizeBytes: 100, status: 'queued' });
  instance.data.ownedBatchId = 'batch-1';
  return instance;
}
function page(index) {
  return {
    ...pages[index], data: { ...structuredClone(pages[index].data), id: 'record-1' },
    setData(patch) { Object.assign(this.data, patch); },
    selectComponent() { return null; },
    async load() {}, async loadInteractions() {},
  };
}
function compose(mode = 'comment', replyToId = '') {
  const instance = page(0);
  Object.assign(instance.data, { canInteract: true, canCompose: true, canModerate: true, composeMode: mode, composeDraft: 'original text', composeAttachmentsReady: true, composeAudioReady: true, composeAttachmentIds: [], composeAudioIds: [], composeBatchId: 'batch-1', replyToId });
  return instance;
}

describe('P0-04 stable operation recovery', { concurrency: false }, () => {
  beforeEach(() => {
    authStore.clearSession();
    authStore.setSession('access-A', 'refresh-A', { id: 'A', status: 'ACTIVE' });
    local.clear();
    uploadService.createSession = async () => session();
    uploadService.complete = async () => completed;
    uploadService.cancel = async () => session('CANCELED');
    uploadService.assembleLocalVideo = async () => ({ success: true });
    compression.compressForUpload = async (input) => ({ ...input, compressed: false });
    binary.putUploadObject = async () => ({ promise: Promise.resolve(), abort() {} });
    binary.createLocalVideoPartUploader = () => ({ promise: Promise.resolve(), abort() {} });
    oss.createOssVideoPartUploader = () => ({ promise: Promise.resolve(), abort() {} });
    checkinRecordStore.appendVersion = () => undefined;
  });

  it('retries an unknown result with the identical key and immutable request snapshot', async () => {
    const calls = [];
    const input = { content: 'original', fileIds: ['f1'] };
    const execute = async (body, key) => { calls.push({ body, key }); if (calls.length === 1) throw timeout(); return { id: 'created' }; };
    const first = runPendingOperation('intent', 'test', input, execute);
    input.content = 'mutated'; input.fileIds.push('f2');
    await assert.rejects(first, { code: 'TIMEOUT' });
    assert.deepEqual(calls[0].body, { content: 'original', fileIds: ['f1'] });
    await runPendingOperation('intent', 'test', calls[0].body, execute);
    assert.deepEqual(calls[0], calls[1]);
    assert.equal(hasPendingOperation('intent'), false);
  });

  it('blocks changed text, attachments or target until the original result is resolved', async () => {
    let calls = 0;
    await assert.rejects(runPendingOperation('intent', 'test', { id: 'one', text: 'old' }, async () => { calls++; throw timeout(); }));
    await assert.rejects(runPendingOperation('intent', 'test', { id: 'two', text: 'new' }, async () => { calls++; }), { code: 'OPERATION_UNRESOLVED' });
    assert.equal(calls, 1);
    assert.deepEqual(pendingOperationInput('intent'), { id: 'one', text: 'old' });
  });

  it('deduplicates simultaneous clicks before random key generation completes', async () => {
    let resolve;
    let calls = 0;
    const execute = () => { calls++; return new Promise((done) => { resolve = done; }); };
    const first = runPendingOperation('intent', 'test', {}, execute);
    const second = runPendingOperation('intent', 'test', {}, execute);
    await tick(); resolve('done');
    assert.deepEqual(await Promise.all([first, second]), ['done', 'done']);
    assert.equal(calls, 1);
  });

  it('does not release an unknown operation after a later conflict/validation error', async () => {
    let originalKey;
    await assert.rejects(runPendingOperation('intent', 'test', {}, async (_, key) => { originalKey = key; throw timeout(); }));
    await assert.rejects(runPendingOperation('intent', 'test', {}, async (_, key) => { assert.equal(key, originalKey); throw new AppError('state changed', 'VALIDATION_FAILED'); }));
    assert.equal(hasPendingOperation('intent'), true);
  });

  it('allows correction after a definite initial validation rejection', async () => {
    let rejectedKey;
    await assert.rejects(runPendingOperation('intent', 'test', { text: 'bad' }, async (_, key) => { rejectedKey = key; throw new AppError('bad', 'VALIDATION_FAILED'); }));
    await runPendingOperation('intent', 'test', { text: 'good' }, async (_, key) => assert.notEqual(key, rejectedKey));
  });

  it('isolates the journal across account changes, including late old failures', async () => {
    let rejectOld;
    const old = runPendingOperation('intent', 'test', { text: 'A' }, () => new Promise((_, reject) => { rejectOld = reject; }));
    await tick();
    authStore.setSession('access-B', 'refresh-B', { id: 'B', status: 'ACTIVE' });
    await assert.rejects(runPendingOperation('intent', 'test', { text: 'B' }, async () => { throw timeout(); }));
    rejectOld(timeout()); await assert.rejects(old);
    assert.deepEqual(pendingOperationInput('intent'), { text: 'B' });
    assert.ok([...local.keys()].every(key => !key.includes('pending')));
    assert.equal(JSON.stringify([...local.values()]).includes('text'), false);
  });

  it('does not send an operation under a new login after key generation was delayed', async () => {
    const original = wx.getRandomValues;
    let callback;
    wx.getRandomValues = (options) => { callback = options; };
    let calls = 0;
    const work = runPendingOperation('intent', 'test', {}, async () => { calls++; });
    authStore.clearSession();
    callback.success({ randomValues: new Uint8Array(16).buffer });
    wx.getRandomValues = original;
    await assert.rejects(work, { code: 'SESSION_CHANGED' });
    assert.equal(calls, 0);
  });

  it('attachment complete timeout retries only complete on the same session', async () => {
    const instance = attachment();
    let creates = 0, puts = 0, completes = 0;
    uploadService.createSession = async () => { creates++; return session(); };
    binary.putUploadObject = async () => { puts++; return { promise: Promise.resolve(), abort() {} }; };
    uploadService.complete = async (id) => { assert.equal(id, 'session-1'); if (++completes === 1) throw timeout(); return completed; };
    await instance.uploadOne('item-1');
    instance.data.items[0].status = 'queued';
    await instance.uploadOne('item-1');
    assert.deepEqual([creates, puts, completes], [1, 1, 2]);
    assert.equal(instance.data.items[0].fileId, 'file-1');
  });

  it('attachment creation timeout compresses once and replays the same key/body despite changed props', async () => {
    const instance = attachment();
    const requests = [];
    let compresses = 0;
    compression.compressForUpload = async (input) => { compresses++; return { ...input, path: '/compressed.jpg', sizeBytes: 50, compressed: true }; };
    uploadService.createSession = async (body, key) => { requests.push({ body: structuredClone(body), key }); if (requests.length === 1) throw timeout(); return session(); };
    await instance.uploadOne('item-1');
    instance.properties.activityId = 'different-activity'; instance.properties.batchId = 'different-batch';
    instance.data.items[0].status = 'queued';
    await instance.uploadOne('item-1');
    assert.equal(compresses, 1);
    assert.deepEqual(requests[0], requests[1]);
    assert.equal(requests[0].body.sizeBytes, 50);
  });

  for (const kind of ['attachment', 'video']) {
    it(`${kind} recovers an already completed session without a grant or retransmission`, async () => {
      const instance = kind === 'attachment' ? attachment() : video();
      uploadService.createSession = async () => ({ ...completed, expiresAt: '2000-01-01T00:00:00Z' });
      binary.putUploadObject = async () => { throw new Error('must not PUT'); };
      binary.createLocalVideoPartUploader = () => { throw new Error('must not upload parts'); };
      if (kind === 'attachment') await instance.uploadOne('item-1'); else await instance.upload();
      assert.equal(kind === 'attachment' ? instance.data.items[0].status : instance.data.item.status, 'uploaded');
    });

    it(`${kind} keeps the original key and session after an expiry response`, async () => {
      const instance = kind === 'attachment' ? attachment() : video();
      uploadService.createSession = async () => ({ ...session(), expiresAt: '2000-01-01T00:00:00Z' });
      const item = () => kind === 'attachment' ? instance.data.items[0] : instance.data.item;
      if (kind === 'attachment') await instance.uploadOne('item-1'); else await instance.upload();
      const key = item().idempotencyKey;
      item().status = 'queued';
      if (kind === 'attachment') await instance.uploadOne('item-1'); else await instance.upload();
      assert.ok(key); assert.equal(item().idempotencyKey, key);
      assert.equal(item().sessionId, 'session-1');
    });
  }

  for (const mode of ['local', 'oss']) {
    it(`${mode} video complete timeout skips parts and assembly on retry`, async () => {
      const instance = video();
      let creates = 0, puts = 0, assemblies = 0, completes = 0;
      uploadService.createSession = async () => { creates++; return session('PENDING', mode); };
      const uploader = () => { puts++; return { promise: Promise.resolve(), abort() {} }; };
      binary.createLocalVideoPartUploader = uploader; oss.createOssVideoPartUploader = uploader;
      uploadService.assembleLocalVideo = async () => { assemblies++; return { success: true }; };
      uploadService.complete = async () => { if (++completes === 1) throw timeout(); return completed; };
      await instance.upload(); instance.data.item.status = 'queued'; await instance.upload();
      assert.deepEqual([creates, puts, assemblies, completes], [1, 1, mode === 'local' ? 1 : 0, 2]);
      assert.equal(instance.data.item.fileId, 'file-1');
    });
  }

  it('local video assembly timeout retries assembly without retransmitting parts', async () => {
    const instance = video();
    let assemblies = 0, puts = 0;
    binary.createLocalVideoPartUploader = () => { puts++; return { promise: Promise.resolve(), abort() {} }; };
    uploadService.assembleLocalVideo = async () => { if (++assemblies === 1) throw timeout(); return { success: true }; };
    await instance.upload(); instance.data.item.status = 'queued'; await instance.upload();
    assert.deepEqual([assemblies, puts], [2, 1]);
    assert.equal(instance.data.item.status, 'uploaded');
  });

  for (const mode of ['comment', 'review', 'reply']) {
    it(`${mode} retry reuses its original key and body without duplicating a committed write`, async () => {
      const instance = compose(mode === 'review' ? 'review' : 'comment', mode === 'reply' ? 'parent-1' : '');
      const method = mode === 'review' ? 'createReview' : mode === 'reply' ? 'createReply' : 'createComment';
      const calls = [];
      checkinInteractionService[method] = async (...args) => { calls.push(args); if (calls.length === 1) throw timeout(); return { id: 'interaction-1' }; };
      await instance.submitCompose();
      instance.closeComposeSheet();
      assert.equal(instance.data.composeDraft, 'original text');
      await instance.submitCompose();
      assert.equal(calls.length, 2); assert.deepEqual(calls[0], calls[1]);
      assert.equal(instance.data.showComposeSheet, false);
      assert.equal(hasPendingOperation('checkin-compose:record-1'), false);
    });
  }

  for (const operation of ['DELETE', 'VOID', 'RESTORE']) {
    it(`${operation} retry keeps its key across page recreation`, async () => {
      const index = operation === 'RESTORE' ? 0 : 1;
      const firstPage = page(index);
      firstPage.data.voidReason = 'original reason';
      const calls = [];
      const method = operation === 'DELETE' ? 'remove' : operation === 'VOID' ? 'void' : 'restore';
      checkinService[method] = async (...args) => { calls.push(args); if (calls.length === 1) throw timeout(); return { status: 'VALID', versionId: 'version-1' }; };
      await firstPage.runLifecycle(operation);
      const secondPage = page(index); secondPage.data.voidReason = 'changed reason';
      secondPage.syncPendingAction();
      if (operation === 'RESTORE') secondPage.data.canRestore = false;
      await secondPage.retryPendingAction();
      assert.deepEqual(calls[0], calls[1]); assert.equal(calls.length, 2);
      assert.equal(hasPendingOperation('checkin-action:record-1'), false);
    });
  }

  it('edit retries its original payload even after inputs change, instead of creating another version', async () => {
    const instance = page(1);
    Object.assign(instance.data, { canEditForm: true, attachmentsReady: true, videoReady: true, audioReady: true, diaryTitle: 'original' });
    instance.buildPayload = () => ({ input: { title: instance.data.diaryTitle, text: 'body' }, empty: false, titleError: '' });
    const calls = [];
    checkinService.edit = async (...args) => { calls.push(args); if (calls.length === 1) throw timeout(); return { status: 'VALID', versionId: 'version-1' }; };
    await instance.onSave();
    instance.onTitleInput({ detail: { value: 'changed' } });
    await instance.onSave();
    assert.equal(calls.length, 2); assert.deepEqual(calls[0], calls[1]);
    assert.equal(calls[1][1].title, 'original');
  });
  it('clears an intent if key generation fails before any request is sent', async () => {
    const original = wx.getRandomValues;
    wx.getRandomValues = (options) => options.fail(new Error('random unavailable'));
    await assert.rejects(runPendingOperation('intent', 'test', {}, async () => { throw new Error('must not send'); }), /random unavailable/);
    wx.getRandomValues = original;
    assert.equal(hasPendingOperation('intent'), false);
    await runPendingOperation('intent', 'test', {}, async () => 'ok');
  });

  it('recovers an unknown comment with attachments after page recreation and interaction closure', async () => {
    const firstPage = compose();
    firstPage.data.composeAttachmentIds = ['image-1'];
    const calls = [];
    checkinInteractionService.createComment = async (...args) => { calls.push(args); if (calls.length === 1) throw timeout(); return { id: 'interaction-1' }; };
    await firstPage.submitCompose();
    const secondPage = page(0); // no current permissions or selected upload components
    await secondPage.retryPendingAction();
    assert.equal(calls.length, 2); assert.deepEqual(calls[0], calls[1]);
    assert.equal(secondPage.data.pendingAction, false);
  });

  it('does not resurrect a submitted comment when its list refresh fails', async () => {
    const instance = compose();
    let writes = 0;
    checkinInteractionService.createComment = async () => { writes++; return { id: 'interaction-1' }; };
    instance.loadInteractions = async () => { throw timeout(); };
    await instance.submitCompose();
    assert.equal(instance.data.composeDraft, '');
    await instance.submitCompose();
    assert.equal(writes, 1);
    assert.equal(hasPendingOperation('checkin-compose:record-1'), false);
  });

  it('recovers an edit after the edit window closes and page inputs are unavailable', async () => {
    const instance = page(1);
    Object.assign(instance.data, { canEditForm: true, attachmentsReady: true, videoReady: true, audioReady: true });
    instance.buildPayload = () => ({ input: { title: 'original', fileIds: ['f1'], batchId: 'b1' }, empty: false, titleError: '' });
    const calls = [];
    checkinService.edit = async (...args) => { calls.push(args); if (calls.length === 1) throw timeout(); return { status: 'VALID', versionId: 'v1' }; };
    await instance.onSave();
    const recreated = page(1);
    recreated.data.canEditForm = false;
    await recreated.retryPendingAction();
    assert.equal(calls.length, 2); assert.deepEqual(calls[0], calls[1]);
    assert.equal(recreated.data.pendingAction, '');
  });

  for (const kind of ['attachment', 'video']) {
    it(`${kind} prevents duplicate starts and stops after identity changes during session creation`, async () => {
      const instance = kind === 'attachment' ? attachment() : video();
      let resolveSession;
      let creates = 0, puts = 0;
      uploadService.createSession = () => { creates++; return new Promise(resolve => { resolveSession = resolve; }); };
      binary.putUploadObject = async () => { puts++; throw new Error('must not PUT'); };
      binary.createLocalVideoPartUploader = () => { puts++; throw new Error('must not upload parts'); };
      const start = () => kind === 'attachment' ? instance.uploadOne('item-1') : instance.upload();
      const first = start(); await tick();
      await start();
      authStore.setSession('B-access', 'B-refresh', { id: 'B', status: 'ACTIVE' });
      resolveSession(session()); await first;
      assert.deepEqual([creates, puts], [1, 0]);
    });
  }

  it('a newly selected video does not inherit the old transfer stage or session', async () => {
    const instance = video();
    await instance.upload();
    await instance.remove();
    let creates = 0;
    uploadService.createSession = async () => { creates++; return session(); };
    await instance.enqueueVideo({ tempFilePath: '/next.mp4', size: 100, duration: 1, thumbTempFilePath: '' });
    await tick();
    assert.equal(creates, 1);
    assert.equal(instance.data.item.fileId, 'file-1');
  });

});
