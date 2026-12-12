/* No object/database writes; tests AssumeRole without printing the issued credentials. Never prints credentials, object keys, signed URLs or SDK messages. */
const OSS = require('ali-oss');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const allowedCodes = new Set([
  'AccessDenied',
  'NoPermission',
  'Forbidden.RAM',
  'EntityNotExist.Role',
  'InvalidParameter.RoleArn',
  'InvalidParameter.Policy',
  'InvalidParameter.DurationSeconds',
  'InvalidAccessKeyId',
  'SignatureDoesNotMatch',
  'RequestTimeTooSkewed',
  'RequestTimeout',
  'ConnectionTimeoutError',
  'ResponseTimeoutError',
  'NoSuchBucket',
  'NoSuchKey',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'InvalidArgument',
  'InvalidRequest',
  'InvalidRange',
  'RequestHasExpired',
  'SecurityTokenExpired',
  'InvalidSecurityToken',
]);

async function safeCloudError(response) {
  if (!response.body) return { cloudCode: 'UNKNOWN' };
  const reader = response.body.getReader();
  let text = '';
  let remaining = 8192;
  try {
    while (remaining > 0) {
      const chunk = await reader.read();
      if (chunk.done) break;
      const bytes = Buffer.from(chunk.value).subarray(0, remaining);
      text += bytes.toString('utf8');
      remaining -= bytes.length;
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
  const code = /<Code>([^<]+)<\/Code>/.exec(text)?.[1];
  const argument = /<ArgumentName>([^<]+)<\/ArgumentName>/.exec(text)?.[1];
  const ec = /<EC>([0-9]{4}-[0-9]{8})<\/EC>/.exec(text)?.[1];
  const argumentsAllowed = new Set([
    'response-content-type',
    'response-content-disposition',
    'Range',
    'Expires',
    'Signature',
    'OSSAccessKeyId',
    'x-oss-signature-version',
  ]);
  return {
    cloudCode: allowedCodes.has(code) ? code : 'UNKNOWN',
    ...(argumentsAllowed.has(argument) ? { argumentName: argument } : {}),
    ...(ec ? { ec } : {}),
  };
}

async function main() {
  const id = process.argv[2];
  if (!/^[a-f0-9-]{36}$/.test(id || '')) throw new Error('FILE_ID_REQUIRED');
  if (process.env.COS_MODE !== 'oss') throw new Error('COS_MODE_IS_NOT_OSS');
  const bucket = process.env.OSS_BUCKET;
  const region = process.env.OSS_REGION;
  if (
    !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket || '') ||
    !/^oss-cn-[a-z0-9-]+$/.test(region || '') ||
    !process.env.OSS_ACCESS_KEY_ID ||
    !process.env.OSS_ACCESS_KEY_SECRET
  )
    throw new Error('OSS_CONFIG_MISSING_OR_INVALID');
  const client = new OSS({
    bucket,
    region,
    accessKeyId: process.env.OSS_ACCESS_KEY_ID,
    accessKeySecret: process.env.OSS_ACCESS_KEY_SECRET,
    secure: true,
    timeout: 8000,
  });
  const report = (stage, result, extra = {}) =>
    console.log(JSON.stringify({ stage, result, ...extra }));
  async function step(stage, operation) {
    try {
      return await operation();
    } catch (error) {
      const code = [error.code, error.name].find((value) => allowedCodes.has(value)) || 'UNKNOWN';
      const status = error.status ?? error.statusCode;
      report(stage, 'FAIL', {
        cloudCode: code,
        ...(Number.isInteger(status) && status >= 100 && status <= 599
          ? { cloudStatus: status }
          : {}),
      });
      process.exitCode = 1;
      return null;
    }
  }
  const acl = await step('GetBucketAcl', () => client.getBucketACL(bucket));
  if (acl) report('GetBucketAcl', acl.acl === 'private' ? 'PASS' : 'BUCKET_NOT_PRIVATE');
  const role = process.env.OSS_STS_ROLE_ARN;
  if (!/^acs:ram::\d+:role\/[a-zA-Z0-9@._/-]+$/.test(role || '')) {
    report('AssumeRole', 'ROLE_ARN_MISSING_OR_INVALID');
    process.exitCode = 1;
  } else {
    const token = await step('AssumeRole', () =>
      new OSS.STS({
        accessKeyId: process.env.OSS_ACCESS_KEY_ID,
        accessKeySecret: process.env.OSS_ACCESS_KEY_SECRET,
      }).assumeRole(
        role,
        {
          Version: '1',
          Statement: [
            {
              Effect: 'Allow',
              Action: ['oss:PutObject', 'oss:AbortMultipartUpload'],
              Resource: [
                'acs:oss:*:*:' +
                  bucket +
                  '/uploads/00000000-0000-0000-0000-000000000000/00000000-0000-0000-0000-000000000000/' +
                  randomUUID() +
                  '.txt',
              ],
              Condition: {
                DateLessThan: { 'acs:CurrentTime': new Date(Date.now() + 600000).toISOString() },
                Bool: { 'acs:SecureTransport': 'true' },
              },
            },
          ],
        },
        900,
        'oss-access-diagnose',
        { timeout: 8000 },
      ),
    );
    if (token) report('AssumeRole', 'PASS');
  }
  const db = new PrismaClient();
  try {
    const file = await step('DatabaseLookup', () =>
      db.file.findUnique({
        where: { id },
        select: {
          bucket: true,
          objectKey: true,
          status: true,
          mimeType: true,
          sizeBytes: true,
          etag: true,
        },
      }),
    );
    if (!file) {
      report('DatabaseLookup', 'FILE_NOT_FOUND_OR_LOOKUP_FAILED');
      return;
    }
    report('DatabaseLookup', 'PASS', {
      storageMatches: file.bucket === bucket,
      fileStatus: file.status,
    });
    const head = await step('HeadObject', () => client.head(file.objectKey));
    if (!head) return;
    const h = head.res.headers;
    const checks = {
      sizeMatches: Number(h['content-length']) === Number(file.sizeBytes),
      mimeMatches: String(h['content-type']).toLowerCase() === file.mimeType.toLowerCase(),
      etagMatches: !file.etag || String(h.etag).replaceAll('"', '') === file.etag,
    };
    report(
      'HeadObject',
      Object.values(checks).every(Boolean) ? 'PASS' : 'METADATA_MISMATCH',
      checks,
    );
    const prefix = await step('GetObjectPrefix', () =>
      client.get(file.objectKey, { headers: { Range: 'bytes=0-15', 'If-Match': h.etag } }),
    );
    if (prefix) report('GetObjectPrefix', 'PASS');
    // API 200 only means a URL was issued. Check that its public HTTPS GET also works.
    async function checkSigned(stage, createUrl, useRange = true) {
      return step(stage, async () => {
        const url = await createUrl();
        const response = await fetch(url, {
          headers: useRange ? { Range: 'bytes=0-15' } : {},
          signal: AbortSignal.timeout(8000),
          redirect: 'error',
        });
        try {
          const contentTypeMatches =
            String(response.headers.get('content-type') || '')
              .split(';')[0]
              .toLowerCase() === file.mimeType.toLowerCase();
          const success = [200, 206].includes(response.status) && contentTypeMatches;
          const error = response.status >= 400 ? await safeCloudError(response) : {};
          report(stage, success ? 'PASS' : 'FAIL', {
            cloudStatus: response.status,
            contentTypeMatches,
            responseFromOss: Boolean(response.headers.get('x-oss-request-id')),
            ...error,
          });
          if (!success) process.exitCode = 1;
        } finally {
          await response.body?.cancel();
        }
      });
    }
    await checkSigned(
      'SignedGet',
      () =>
        client.signatureUrl(file.objectKey, {
          method: 'GET',
          expires: 60,
          response: { 'content-disposition': 'inline' },
        }),
      false,
    );
    await checkSigned('SignedGetRange', () =>
      client.signatureUrl(file.objectKey, {
        method: 'GET',
        expires: 60,
        response: { 'content-disposition': 'inline' },
      }),
    );
    await checkSigned('SignedGetWithoutOverrides', () =>
      client.signatureUrl(file.objectKey, { method: 'GET', expires: 60 }),
    );
    await checkSigned('SignedGetV4', () =>
      client.signatureUrlV4(
        'GET',
        60,
        {
          queries: {
            'response-content-disposition': 'inline',
          },
        },
        file.objectKey,
      ),
    );
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  const known = new Set([
    'FILE_ID_REQUIRED',
    'COS_MODE_IS_NOT_OSS',
    'OSS_CONFIG_MISSING_OR_INVALID',
  ]);
  console.error(
    JSON.stringify({
      result: 'FAIL',
      reason: known.has(error.message) ? error.message : 'DIAGNOSIS_FAILED',
    }),
  );
  process.exitCode = 1;
});
