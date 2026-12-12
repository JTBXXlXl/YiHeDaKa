const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, writeFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');

test('diagnosis separates STS denial, missing objects and metadata mismatches without exposing secrets', async () => {
  const fixture = await mkdtemp(join(tmpdir(), 'easyhe-oss-diagnose-'));
  const preload = join(fixture, 'fake-services.cjs');
  try {
    await writeFile(
      preload,
      `
const Module = require('node:module');
const original = Module._load;
class FakeOSS {
  async getBucketACL() { return { acl: 'private' }; }
  async head() { if (process.env.CASE === 'missing') throw { status: 404, code: 'NoSuchKey', message: 'SECRET_VALUE' }; return { res: { headers: { 'content-length': '3', 'content-type': 'image/png', etag: '"cloud-etag"' } } }; }
  async get() { return { content: Buffer.from('SECRET_CONTENT') }; }
  signatureUrl() { return 'https://test-private.oss-cn-hangzhou.aliyuncs.com/SECRET_OBJECT_KEY?Signature=SECRET_VALUE'; }
  async signatureUrlV4() { return 'https://test-private.oss-cn-hangzhou.aliyuncs.com/SECRET_OBJECT_KEY?x-oss-signature=SECRET_VALUE'; }
}
global.fetch = async (url) => {
 const failed = ['signed403', 'signed400'].includes(process.env.CASE) && !url.includes('x-oss-signature=');
 const status = failed ? (process.env.CASE === 'signed403' ? 403 : 400) : 206;
 let read = false;
 return { status, headers: { get: (name) => name === 'x-oss-request-id' ? 'oss-request' : (failed ? 'application/xml' : 'image/png') }, body: { cancel: async () => {}, getReader: () => ({ read: async () => {
   if(read) return { done: true }; read = true; return { done: false, value: Buffer.from('<Error><Code>' + (status === 400 ? 'InvalidArgument' : 'AccessDenied') + '</Code><ArgumentName>response-content-type</ArgumentName><EC>0002-00000001</EC><Message>SECRET_VALUE</Message><Signature>SECRET_VALUE</Signature><Key>SECRET_OBJECT_KEY</Key></Error>') };
 }, cancel: async () => {}, releaseLock() {} }) } };
};
FakeOSS.STS = class { async assumeRole() { if(process.env.CASE === 'sts') throw { code: 'NoPermission', status: 403, message: 'SECRET_VALUE', headers: { Authorization: 'SECRET_VALUE' } }; return { credentials: { AccessKeyId: 'SECRET_VALUE', AccessKeySecret: 'SECRET_VALUE', SecurityToken: 'SECRET_VALUE' } }; } };
class FakePrisma { constructor() { this.file = { findUnique: async () => process.env.CASE === 'nofile' ? null : { bucket: 'test-private', objectKey: 'SECRET_OBJECT_KEY', status: 'BOUND', sizeBytes: 3n, mimeType: 'image/png', etag: process.env.CASE === 'mismatch' ? 'old-etag' : 'cloud-etag' } }; } async $disconnect() {} }
Module._load = function(name, ...args) { if(name === 'ali-oss') return FakeOSS; if(name === '@prisma/client') return { PrismaClient: FakePrisma }; return original.call(this, name, ...args); };
`,
    );
    for (const scenario of [
      'ok',
      'sts',
      'missing',
      'mismatch',
      'nofile',
      'signed403',
      'signed400',
    ]) {
      const result = spawnSync(
        process.execPath,
        [
          '--require',
          preload,
          'scripts/oss-access-diagnose.cjs',
          '11111111-1111-4111-8111-111111111111',
        ],
        {
          encoding: 'utf8',
          env: {
            ...process.env,
            NODE_OPTIONS: '',
            CASE: scenario,
            COS_MODE: 'oss',
            OSS_BUCKET: 'test-private',
            OSS_REGION: 'oss-cn-hangzhou',
            OSS_STS_ROLE_ARN: 'acs:ram::123456:role/upload',
            OSS_ACCESS_KEY_ID: 'SECRET_VALUE',
            OSS_ACCESS_KEY_SECRET: 'SECRET_VALUE',
          },
        },
      );
      const output = result.stdout + result.stderr;
      assert.doesNotMatch(
        output,
        /SECRET_VALUE|SECRET_CONTENT|SECRET_OBJECT_KEY|AccessKeySecret|SecurityToken/,
      );
      const stages = result.stdout.trim().split('\n').map(JSON.parse);
      assert.ok(stages.some((stage) => stage.stage === 'GetBucketAcl' && stage.result === 'PASS'));
      const sts = stages.find((stage) => stage.stage === 'AssumeRole');
      assert.equal(sts.result, scenario === 'sts' ? 'FAIL' : 'PASS');
      if (scenario === 'sts') assert.equal(sts.cloudCode, 'NoPermission');
      if (scenario === 'missing')
        assert.equal(stages.find((stage) => stage.stage === 'HeadObject').cloudCode, 'NoSuchKey');
      if (scenario === 'mismatch') {
        const head = stages.find((stage) => stage.stage === 'HeadObject');
        assert.equal(head.result, 'METADATA_MISMATCH');
        assert.equal(head.etagMatches, false);
        assert.equal(head.sizeMatches, true);
      }
      if (scenario === 'ok' || scenario === 'signed403' || scenario === 'signed400') {
        const signed = stages.find((stage) => stage.stage === 'SignedGetRange');
        assert.equal(signed.result, scenario === 'ok' ? 'PASS' : 'FAIL');
        assert.equal(
          signed.cloudStatus,
          scenario === 'ok' ? 206 : scenario === 'signed403' ? 403 : 400,
        );
        if (scenario !== 'ok') {
          assert.equal(
            signed.cloudCode,
            scenario === 'signed400' ? 'InvalidArgument' : 'AccessDenied',
          );
          assert.equal(signed.argumentName, 'response-content-type');
          assert.equal(signed.ec, '0002-00000001');
          assert.equal(stages.find((stage) => stage.stage === 'SignedGetV4').result, 'PASS');
        }
      }
      if (scenario === 'nofile')
        assert.ok(
          stages.some(
            (stage) =>
              stage.stage === 'DatabaseLookup' &&
              stage.result === 'FILE_NOT_FOUND_OR_LOOKUP_FAILED',
          ),
        );
    }
  } finally {
    await rm(fixture, { recursive: true, force: true });
  }
});
