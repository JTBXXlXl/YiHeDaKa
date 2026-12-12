import OSS from 'ali-oss';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { StorageGateway } from '../src/modules/file/storage.gateway';
import { validateEnvironment } from '../src/config/environment';
import type { EnvironmentVariables } from '../src/config/environment';
import { OssReadinessService } from '../src/modules/file/oss-readiness.service';
import type { PrismaService } from '../src/database/prisma.service';

const values = {
  DATABASE_URL: 'postgresql://test:test@localhost:5432/test',
  REDIS_HOST: 'localhost',
  COS_MODE: 'oss',
  OSS_BUCKET: 'test-private',
  OSS_REGION: 'oss-cn-hangzhou',
  OSS_ACCESS_KEY_ID: 'fake-id',
  OSS_ACCESS_KEY_SECRET: 'fake-secret',
  OSS_STS_ROLE_ARN: 'acs:ram::123456:role/upload',
};
const configuration = () =>
  new ConfigService<EnvironmentVariables, true>(validateEnvironment(values));
const key = () => `uploads/${randomUUID()}/${randomUUID()}/${randomUUID()}.png`;
const response = (extra: object = {}) => ({
  res: { headers: { 'content-length': '12', 'content-type': 'image/png', etag: '"new-etag"' } },
  ...extra,
});

describe('OSS storage', () => {
  beforeEach(() => jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  it('logs safe cloud codes and operations while withholding SDK messages and credentials', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn');
    const head = jest.spyOn(OSS.prototype, 'head').mockRejectedValue({
      code: 'AccessDenied',
      status: 403,
      message: 'fake-secret https://example.com/?Signature=private',
      headers: { Authorization: 'private' },
    });
    const gateway = new StorageGateway(configuration());
    await expect(gateway.head(key())).rejects.toMatchObject({ status: 503 });
    expect(warn).toHaveBeenCalledWith({
      event: 'oss_operation_failed',
      operation: 'HeadObject',
      cloudCode: 'AccessDenied',
      cloudStatus: 403,
    });
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(
      /fake-secret|Signature|Authorization|private/,
    );
    head.mockRejectedValue({ code: 'fake-secret', name: 'also-secret', message: 'private' });
    await expect(gateway.head(key())).rejects.toMatchObject({ status: 503 });
    expect(warn).toHaveBeenLastCalledWith({
      event: 'oss_operation_failed',
      operation: 'HeadObject',
      cloudCode: 'UNKNOWN',
    });
  });

  it('requires a role ARN, rejects user ARNs and does not affect local defaults', () => {
    expect(configuration().get('COS_MODE')).toBe('oss');
    expect(() =>
      validateEnvironment({ ...values, OSS_STS_ROLE_ARN: 'acs:ram::123456:user/test' }),
    ).toThrow('RAM 角色 ARN');
    expect(() => validateEnvironment({ ...values, OSS_ACCESS_KEY_SECRET: '' })).toThrow('访问凭证');
    expect(() => validateEnvironment({ ...values, OSS_BUCKET: 'test@example.com' })).toThrow(
      '私有桶',
    );
    expect(
      validateEnvironment({ DATABASE_URL: values.DATABASE_URL, REDIS_HOST: 'localhost' }).COS_MODE,
    ).toBe('local');
  });

  it('scopes temporary credentials to one object, HTTPS and the session deadline', async () => {
    jest.spyOn(OSS.prototype, 'getBucketACL').mockResolvedValue({ acl: 'private' } as never);
    const assume = jest.spyOn(OSS.STS.prototype, 'assumeRole').mockResolvedValue({
      credentials: {
        AccessKeyId: 'temporary-id',
        AccessKeySecret: 'temporary-secret',
        SecurityToken: 'temporary-token',
        Expiration: new Date(Date.now() + 900000).toISOString(),
      },
    });
    const gateway = new StorageGateway(configuration());
    const objectKey = key();
    const expires = new Date(Date.now() + 600000);
    const grant = await gateway.issue(objectKey, randomUUID(), expires, true);
    expect(gateway.isLocal()).toBe(false);
    expect(grant).toMatchObject({
      mode: 'oss',
      bucket: 'test-private',
      expiresAt: expires,
      credentials: { tmpSecretId: 'temporary-id' },
    });
    expect(JSON.stringify(grant)).not.toContain('fake-secret');
    expect(assume).toHaveBeenCalledWith(
      values.OSS_STS_ROLE_ARN,
      expect.objectContaining({
        Statement: [
          expect.objectContaining({
            Action: ['oss:PutObject', 'oss:AbortMultipartUpload'],
            Resource: [`acs:oss:*:*:test-private/${objectKey}`],
            Condition: {
              DateLessThan: { 'acs:CurrentTime': expires.toISOString() },
              Bool: { 'acs:SecureTransport': 'true' },
            },
          }),
          expect.objectContaining({
            Effect: 'Deny',
            Condition: {
              StringEquals: { 'oss:x-oss-object-acl': ['public-read', 'public-read-write'] },
            },
          }),
        ],
      }),
      900,
      expect.any(String),
      expect.objectContaining({ timeout: 8000 }),
    );
    await expect(
      gateway.issue(`sealed/${randomUUID()}/${objectKey}`, randomUUID(), expires),
    ).rejects.toMatchObject({ status: 503 });
    await expect(
      gateway.putLocal(objectKey, {
        bytes: Buffer.from('x'),
        sizeBytes: 1,
        mimeType: 'text/plain',
      }),
    ).rejects.toMatchObject({ status: 503 });
  });

  it('rejects public buckets and maps cloud failures without exposing SDK errors', async () => {
    const acl = jest
      .spyOn(OSS.prototype, 'getBucketACL')
      .mockResolvedValue({ acl: 'public-read' } as never);
    const assume = jest.spyOn(OSS.STS.prototype, 'assumeRole');
    const gateway = new StorageGateway(configuration());
    await expect(
      gateway.issue(key(), randomUUID(), new Date(Date.now() + 600000)),
    ).rejects.toMatchObject({ status: 503 });
    expect(assume).not.toHaveBeenCalled();
    acl.mockRejectedValue(new Error('fake-secret'));
    await expect(
      gateway.putBookCover(randomUUID(), 'png', 'image/png', Buffer.from('x')),
    ).rejects.toMatchObject({ message: '存储服务暂不可用' });
  });

  it('conditionally seals objects outside client grants and verifies resulting metadata', async () => {
    jest.spyOn(OSS.prototype, 'getBucketACL').mockResolvedValue({ acl: 'private' } as never);
    const copy = jest.spyOn(OSS.prototype, 'copy').mockResolvedValue({} as never);
    jest.spyOn(OSS.prototype, 'head').mockResolvedValue(response() as never);
    const gateway = new StorageGateway(configuration());
    const result = await gateway.seal(key(), {
      sizeBytes: 12,
      mimeType: 'image/png',
      etag: 'old-etag',
    });
    expect(result.objectKey).toMatch(/^sealed\//);
    expect(copy).toHaveBeenCalledWith(result.objectKey, expect.any(String), {
      headers: {
        'x-oss-copy-source-if-match': '"old-etag"',
        'x-oss-object-acl': 'private',
        'x-oss-metadata-directive': 'REPLACE',
        'Content-Type': 'image/png',
      },
    });
    expect(result.etag).toBe('new-etag');
  });

  it('preserves not-found handling, conditional reads and 60-second HTTPS access', async () => {
    const head = jest.spyOn(OSS.prototype, 'head').mockRejectedValue({ status: 404 });
    const get = jest
      .spyOn(OSS.prototype, 'get')
      .mockResolvedValue({ content: Buffer.from('png') } as never);
    const sign = jest
      .spyOn(OSS.prototype, 'signatureUrl')
      .mockReturnValue('https://test-private.oss-cn-hangzhou.aliyuncs.com/private?Signature=test');
    const gateway = new StorageGateway(configuration());
    const objectKey = key();
    expect(await gateway.head(objectKey)).toBeNull();
    head.mockRejectedValue({ status: 403, message: 'fake-secret' });
    await expect(gateway.head(objectKey)).rejects.toMatchObject({ status: 503 });
    expect(await gateway.prefix(objectKey, 'etag')).toEqual(Buffer.from('png'));
    expect(get).toHaveBeenCalledWith(
      objectKey,
      expect.objectContaining({ headers: { Range: 'bytes=0-15', 'If-Match': '"etag"' } }),
    );
    const access = gateway.accessUrl(objectKey, randomUUID(), 'DOWNLOAD', 'application/pdf');
    expect(access.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 60000);
    expect(sign).toHaveBeenCalledWith(
      objectKey,
      expect.objectContaining({
        response: { 'content-disposition': 'attachment' },
      }),
    );
    expect(sign.mock.calls[0][1]?.expires).toBeLessThanOrEqual(60);
    await expect(gateway.range(objectKey, 0, 9 * 1024 * 1024)).rejects.toMatchObject({
      status: 503,
    });
  });

  it('fails startup before switching an unmigrated database to OSS', async () => {
    const db = {
      file: { findFirst: jest.fn().mockResolvedValue({ id: 'old' }) },
      uploadSession: { findFirst: jest.fn().mockResolvedValue(null) },
      uploadStreamLease: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    await expect(
      new OssReadinessService(configuration(), db as unknown as PrismaService).onModuleInit(),
    ).rejects.toThrow('完成历史对象迁移');
    db.file.findFirst.mockResolvedValue(null);
    await expect(
      new OssReadinessService(configuration(), db as unknown as PrismaService).onModuleInit(),
    ).resolves.toBeUndefined();
  });

  it('issues real SDK preview and download URLs without forbidden Content-Type overrides', () => {
    const gateway = new StorageGateway(configuration());
    const objectKey = key();
    for (const mode of ['PREVIEW', 'DOWNLOAD'] as const) {
      const grant = gateway.accessUrl(objectKey, randomUUID(), mode, 'image/png');
      const url = new URL(grant.url);
      expect(url.protocol).toBe('https:');
      expect(url.searchParams.has('response-content-type')).toBe(false);
      expect(url.searchParams.get('response-content-disposition')).toBe(
        mode === 'PREVIEW' ? 'inline' : 'attachment',
      );
      expect(url.searchParams.get('Signature')).toBeTruthy();
      expect(Number(url.searchParams.get('Expires'))).toBeLessThanOrEqual(
        Math.floor(Date.now() / 1000) + 60,
      );
    }
  });
});
