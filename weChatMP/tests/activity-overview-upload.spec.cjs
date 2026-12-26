const { it } = require('node:test');
const assert = require('node:assert/strict');
global.wx = { getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }), getStorageSync: () => '', setStorageSync() {}, removeStorageSync() {} };
const media = require('../.test-build/services/profile-media.js');
let definition;
global.Page = value => { definition = value; };
require('../.test-build/feature-pages/activity-create/index.js');
function instance() {
 const p = { ...definition, data: structuredClone(definition.data), overviewSessionByFileId: {} };
 p.setData = patch => Object.assign(p.data, patch);
 p.markDirty = () => {};
 return p;
}
async function pick(p, files) {
 let completion;
 wx.chooseMedia = options => { completion = options.success({ tempFiles: files.map(tempFilePath => ({ tempFilePath, size: 1024 })) }); };
 await p.addOverviewImages();
 await completion;
}
it('adding a second image preserves the first image and its upload session', async () => {
 const p = instance();
 let n = 0;
 media.uploadOverviewMedia = async () => ({ fileId: `file-${++n}`, sessionId: `session-${n}` });
 await pick(p, ['/one.jpg']);
 await pick(p, ['/two.jpg']);
 assert.deepEqual(p.data.overviewFileIds, ['file-1', 'file-2']);
 assert.equal(p.overviewSessionByFileId['file-1'], 'session-1');
 assert.equal(p.overviewSessionByFileId['file-2'], 'session-2');
});
it('one failed image does not discard successful uploads or stop later images', async () => {
 const p = instance();
 media.uploadOverviewMedia = async input => {
  if (input.path === '/bad.jpg') throw new Error('上传失败');
  return { fileId: input.path, sessionId: input.path + '-session' };
 };
 await pick(p, ['/one.jpg','/bad.jpg','/three.jpg']);
 assert.deepEqual(p.data.overviewFileIds, ['/one.jpg','/three.jpg']);
 assert.equal(p.overviewSessionByFileId['/one.jpg'], '/one.jpg-session');
 assert.match(p.data.error, /1 张图片上传失败/);
 assert.equal(p.data.overviewUploading, false);
});
it('detects image type when the selected temporary path lacks an extension', async () => {
 const p = instance();
 wx.getImageInfo = options => options.success({ type: 'png' });
 let name;
 media.uploadOverviewMedia = async input => { name = input.nameHint; return { fileId: 'image', sessionId: 'session' }; };
 await pick(p, ['/temporary-image']);
 assert.match(name, /\.png$/);
 assert.deepEqual(p.data.overviewFileIds, ['image']);
});
it('editing a draft uploads overview images as profile media without a checkin activity scope', async () => {
 const p = instance();
 p.data.editingId = 'draft-activity';
 let payload;
 media.uploadOverviewMedia = async input => { payload = input; return { fileId: 'new-picture', sessionId: 'new-session' }; };
 await pick(p, ['/draft-picture.jpg']);
 assert.equal(payload.activityId, undefined);
 assert.deepEqual(p.data.overviewFileIds, ['new-picture']);
 assert.equal(p.data.error, '');
});
