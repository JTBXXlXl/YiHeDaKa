const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');

global.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  getStorageSync: () => '', setStorageSync: () => {}, removeStorageSync: () => {},
  arrayBufferToBase64: (data) => Buffer.from(data).toString('base64'),
};
const { ossAuthorization, createOssVideoPartUploader } = require('../.test-build/utils/oss-put');
const { putUploadObject } = require('../.test-build/utils/cos-put');
const objectKey = 'uploads/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/33333333-3333-4333-8333-333333333333.mp4';
const grant = () => ({ mode: 'oss', bucket: 'test-private', region: 'oss-cn-hangzhou', objectKey,
  expiresAt: new Date(Date.now() + 600000).toISOString(), credentials: { tmpSecretId: 'temporary-id', tmpSecretKey: 'temporary-secret', sessionToken: 'temporary-token' } });

test('OSS signing matches the canonical resource and private ACL, without API Bearer', () => {
  const date = 'Mon, 23 Nov 2026 00:00:00 GMT';
  const signed = ossAuthorization(grant(), 'PUT', 'image/png', date);
  const canonical = `PUT\n\nimage/png\n${date}\nx-oss-date:${date}\nx-oss-object-acl:private\nx-oss-security-token:temporary-token\n/test-private/${objectKey}`;
  assert.equal(signed.header.Authorization, `OSS temporary-id:${createHmac('sha1', 'temporary-secret').update(canonical).digest('base64')}`);
  assert.equal(signed.url, `https://test-private.oss-cn-hangzhou.aliyuncs.com/${objectKey}`);
  assert.doesNotMatch(signed.header.Authorization, /Bearer/);
  const part = ossAuthorization(grant(), 'PUT', 'application/octet-stream', date, { uploadId: 'A+B=', partNumber: '2' });
  assert.match(part.url, /\?partNumber=2&uploadId=A%2BB%3D$/);
  assert.equal(part.header['x-oss-object-acl'], undefined);
});

test('rejects expired credentials, sealed keys and invalid destinations before making requests', () => {
  for (const patch of [{ expiresAt: new Date(0).toISOString() }, { expiresAt: 'invalid' }, { objectKey: `sealed/uuid/${objectKey}` }, { bucket: 'evil.example.com' }, { region: 'evil.example.com' }]) {
    assert.throws(() => ossAuthorization({ ...grant(), ...patch }, 'PUT', 'image/png', new Date().toUTCString()), /凭证无效或已过期/);
  }
});

test('normal object upload sends bytes directly to OSS and propagates failure', async () => {
  wx.getFileSystemManager = () => ({ readFile: (input) => input.success({ data: new ArrayBuffer(4) }) });
  let request;
  wx.request = (input) => { request = input; queueMicrotask(() => input.success({ statusCode: 200 })); return { abort() {} }; };
  const task = await putUploadObject({ grant: grant(), filePath: 'local', mimeType: 'image/png' });
  await task.promise;
  assert.match(request.url, /^https:\/\/test-private\.oss-cn-hangzhou\.aliyuncs\.com\//);
  assert.equal(request.method, 'PUT');
  assert.equal(request.data.byteLength, 4);
  assert.match(request.header.Authorization, /^OSS temporary-id:/);
  wx.request = (input) => { queueMicrotask(() => input.success({ statusCode: 403 })); return { abort() {} }; };
  await assert.rejects((await putUploadObject({ grant: grant(), filePath: 'local', mimeType: 'image/png' })).promise, /对象上传失败/);
});

test('multipart reads bounded slices, sends ordered parts and completes directly on OSS', async () => {
  const requests = []; const reads = []; const partSize = 5 * 1024 * 1024;
  wx.getFileSystemManager = () => ({ readFile: (input) => { reads.push([input.position, input.length]); input.success({ data: new ArrayBuffer(input.length) }); } });
  wx.request = (input) => {
    requests.push(input);
    queueMicrotask(() => input.success({ statusCode: 200, header: { ETag: '"ABC123"' }, data: input.url.endsWith('?uploads') ? '<InitiateMultipartUploadResult><UploadId>UPLOAD123</UploadId></InitiateMultipartUploadResult>' : '<CompleteMultipartUploadResult/>' }));
    return { abort() {} };
  };
  await createOssVideoPartUploader({ grant: grant(), filePath: 'video', mimeType: 'video/mp4', sizeBytes: partSize + 3, partSizeBytes: partSize, partCount: 2 }).promise;
  assert.deepEqual(reads, [[0, partSize], [partSize, 3]]);
  assert.deepEqual(requests.map((r) => r.method), ['POST', 'PUT', 'PUT', 'POST']);
  assert.equal(requests[0].header['content-type'], 'video/mp4');
  assert.match(requests[3].data, /<PartNumber>1<\/PartNumber><ETag>"ABC123"/);
  assert.match(requests[3].data, /<PartNumber>2<\/PartNumber>/);
  assert.ok(requests.every((r) => r.url.startsWith('https://test-private.oss-cn-hangzhou.aliyuncs.com/')));
});

test('multipart failures abort cloud parts and reject the upload', async () => {
  const requests = [];
  wx.getFileSystemManager = () => ({ readFile: (input) => input.success({ data: new ArrayBuffer(input.length) }) });
  wx.request = (input) => {
    requests.push(input);
    queueMicrotask(() => input.success({ statusCode: input.method === 'PUT' ? 403 : 200, header: {}, data: '<UploadId>UPLOAD123</UploadId>' }));
    return { abort() {} };
  };
  await assert.rejects(createOssVideoPartUploader({ grant: grant(), filePath: 'video', mimeType: 'video/mp4', sizeBytes: 3, partSizeBytes: 5 * 1024 * 1024, partCount: 1 }).promise, /分片上传失败/);
  assert.equal(requests.at(-1).method, 'DELETE');
  assert.match(requests.at(-1).url, /uploadId=UPLOAD123/);
});
