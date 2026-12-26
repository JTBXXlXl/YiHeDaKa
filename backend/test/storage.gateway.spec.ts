import COS from 'cos-nodejs-sdk-v5';
import { randomUUID } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import * as STS from 'qcloud-cos-sts';
import { StorageGateway } from '../src/modules/file/storage.gateway';
import type { EnvironmentVariables } from '../src/config/environment';
import type { ConfigService } from '@nestjs/config';

jest.mock('qcloud-cos-sts', () => ({
  ...jest.requireActual<Record<string, unknown>>('qcloud-cos-sts'),
  getCredential: jest.fn(),
}));

const values = {
  COS_MODE: 'cos',
  COS_BUCKET: 'test-1250000000',
  COS_REGION: 'ap-guangzhou',
  COS_SECRET_ID: 'fake-id',
  COS_SECRET_KEY: 'fake-key',
};
const config = { get: (key: keyof typeof values) => values[key] } as ConfigService<
  EnvironmentVariables,
  true
>;

describe('COS gateway contract', () => {
  beforeEach(() => jest.mocked(STS.getCredential).mockClear());
  afterEach(() => jest.restoreAllMocks());

  it('conditionally copies validated uploads to a private key outside all client upload grants', async () => {
    const copy = jest.spyOn(COS.prototype, 'putObjectCopy').mockResolvedValue({} as never);
    jest.spyOn(COS.prototype, 'headObject').mockResolvedValue({
      headers: {
        'content-length': '12',
        'content-type': 'image/png',
        etag: 'sealed-etag',
      },
    } as never);
    const gateway = new StorageGateway(config);
    const source = `uploads/${randomUUID()}/${randomUUID()}/${randomUUID()}.png`;
    const sealed = await gateway.seal(source, {
      sizeBytes: 12,
      mimeType: 'image/png',
      etag: 'validated-etag',
    });
    expect(sealed.objectKey).toMatch(/^sealed\/[0-9a-f-]{36}\/uploads\//);
    expect(copy).toHaveBeenCalledWith(
      expect.objectContaining({
        Key: sealed.objectKey,
        ACL: 'private',
        CopySourceIfMatch: '"validated-etag"',
      }),
    );
    await expect(
      gateway.issue(sealed.objectKey, randomUUID(), new Date(Date.now() + 60000)),
    ).rejects.toMatchObject({ status: 503 });
  });

  it('writes export XLSX only under a private export key', async () => {
    const put = jest
      .spyOn(COS.prototype, 'uploadFile')
      .mockResolvedValue({ ETag: 'etag' } as never);
    const gateway = new StorageGateway(config);
    const id = randomUUID();
    const source = resolve(`export-contract-${id}.xlsx`);
    await writeFile(source, Buffer.from('test xlsx payload'));
    try {
      const objectKey = await gateway.putExport(id, source);
      expect(objectKey).toMatch(new RegExp(`^exports/${id}/[0-9a-f-]{36}\\.xlsx$`));
      expect(put).toHaveBeenCalledWith(
        expect.objectContaining({
          Key: objectKey,
          ACL: 'private',
          ContentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }),
      );
      const retryKey = await gateway.putExport(id, source);
      expect(retryKey).not.toBe(objectKey);
      await expect(gateway.putExport('../escape', source)).rejects.toMatchObject({ status: 503 });
    } finally {
      await rm(source, { force: true });
    }
  });

  it('uses a private bucket and signs only the exact object', async () => {
    jest
      .spyOn(COS.prototype, 'getBucketAcl')
      .mockResolvedValue({ ACL: 'private', Grants: [] } as never);
    const credential = jest.mocked(STS.getCredential);
    credential.mockResolvedValue({
      expiredTime: Math.floor(Date.now() / 1000) + 600,
      credentials: {
        tmpSecretId: 'temporary-id',
        tmpSecretKey: 'temporary-key',
        sessionToken: 'temporary-token',
      },
    } as never);
    const gateway = new StorageGateway(config);
    const key =
      'uploads/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/33333333-3333-4333-8333-333333333333.png';
    const grant = await gateway.issue(
      key,
      '33333333-3333-4333-8333-333333333333',
      new Date(Date.now() + 600_000),
    );
    expect(grant.mode).toBe('cos');
    expect(credential).toHaveBeenCalledTimes(1);
    const policy = credential.mock.calls[0][0].policy as { statement: { resource: string }[] };
    expect(policy.statement[0].resource).toContain(key);
    expect(policy.statement[0].resource).not.toContain('*');
  });

  it('limits video multipart credentials to four actions on one object', async () => {
    jest
      .spyOn(COS.prototype, 'getBucketAcl')
      .mockResolvedValue({ ACL: 'private', Grants: [] } as never);
    const credential = jest.mocked(STS.getCredential).mockResolvedValue({
      expiredTime: Math.floor(Date.now() / 1000) + 600,
      credentials: { tmpSecretId: 'id', tmpSecretKey: 'key', sessionToken: 'token' },
    } as never);
    const gateway = new StorageGateway(config);
    const key =
      'uploads/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/33333333-3333-4333-8333-333333333333.mp4';
    await gateway.issue(
      key,
      '33333333-3333-4333-8333-333333333333',
      new Date(Date.now() + 600_000),
      true,
    );
    const statement = (
      credential.mock.calls[0][0].policy as {
        statement: Array<{ action: string; resource: string }>;
      }
    ).statement;
    expect(statement.map((item) => item.action).sort()).toEqual([
      'name/cos:AbortMultipartUpload',
      'name/cos:CompleteMultipartUpload',
      'name/cos:InitiateMultipartUpload',
      'name/cos:UploadPart',
    ]);
    expect(
      statement.every((item) => item.resource.includes(key) && !item.resource.includes('*')),
    ).toBe(true);
  });

  it('rejects a public bucket and does not issue credentials', async () => {
    jest
      .spyOn(COS.prototype, 'getBucketAcl')
      .mockResolvedValue({ ACL: 'public-read', Grants: [] } as never);
    const credential = jest.mocked(STS.getCredential).mockResolvedValue({} as never);
    const gateway = new StorageGateway(config);
    await expect(
      gateway.issue(
        'uploads/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/33333333-3333-4333-8333-333333333333.png',
        '33333333-3333-4333-8333-333333333333',
        new Date(Date.now() + 600_000),
      ),
    ).rejects.toMatchObject({ status: 503 });
    expect(credential).not.toHaveBeenCalled();
  });

  it('maps missing objects and COS failures without exposing provider details', async () => {
    const head = jest.spyOn(COS.prototype, 'headObject');
    const gateway = new StorageGateway(config);
    head.mockRejectedValueOnce({ statusCode: 404, code: 'NoSuchKey' });
    expect(await gateway.head('key')).toBeNull();
    head.mockRejectedValueOnce({ statusCode: 429, code: 'TooManyRequests' });
    await expect(gateway.head('key')).rejects.toMatchObject({ status: 503 });
    head.mockResolvedValueOnce({
      headers: { 'content-length': '8', 'content-type': 'image/png', etag: '"abc"' },
    } as never);
    expect(await gateway.head('key')).toEqual({ sizeBytes: 8, mimeType: 'image/png', etag: 'abc' });
  });

  it('maps STS timeout to retryable service unavailability', async () => {
    jest
      .spyOn(COS.prototype, 'getBucketAcl')
      .mockResolvedValue({ ACL: 'private', Grants: [] } as never);
    jest.mocked(STS.getCredential).mockRejectedValue(new Error('timeout') as never);
    const gateway = new StorageGateway(config);
    await expect(
      gateway.issue(
        'uploads/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/33333333-3333-4333-8333-333333333333.png',
        '33333333-3333-4333-8333-333333333333',
        new Date(Date.now() + 600_000),
      ),
    ).rejects.toMatchObject({ status: 503 });
  });

  it('signs a 60-second HTTPS GET URL for the exact private object', () => {
    const sign = jest
      .spyOn(COS.prototype, 'getObjectUrl')
      .mockReturnValue('https://example.cos.ap-guangzhou.myqcloud.com/signed');
    const gateway = new StorageGateway(config);
    const key =
      'uploads/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/33333333-3333-4333-8333-333333333333.png';
    const result = gateway.accessUrl(
      key,
      '33333333-3333-4333-8333-333333333333',
      'PREVIEW',
      'image/png',
    );
    expect(result.url).toMatch(/^https:\/\//);
    expect(result.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(60_000);
    expect(sign).toHaveBeenCalledWith(
      expect.objectContaining({
        Key: key,
        Sign: true,
        Method: 'GET',
        Protocol: 'https:',
      }),
    );
    const expires = Number((sign.mock.calls[0][0] as unknown as { Expires: number }).Expires);
    expect(expires).toBeGreaterThanOrEqual(59);
    expect(expires).toBeLessThanOrEqual(60);
  });

  it('persists local objects across gateway restart and expires access grants', async () => {
    const storageRoot = `storage/test-gateway-${randomUUID()}`;
    const localConfig = {
      get: (key: string) =>
        key === 'COS_MODE' ? 'local' : key === 'LOCAL_STORAGE_ROOT' ? storageRoot : '',
    } as ConfigService<EnvironmentVariables, true>;
    const gateway = new StorageGateway(localConfig);
    const bytes = Buffer.from('%PDF-1.7');
    const key = `uploads/${randomUUID()}/${randomUUID()}/${randomUUID()}.pdf`;
    try {
      await gateway.putLocal(key, { bytes, sizeBytes: bytes.length, mimeType: 'application/pdf' });
      const restarted = new StorageGateway(localConfig);
      expect(await restarted.head(key)).toMatchObject({
        sizeBytes: bytes.length,
        mimeType: 'application/pdf',
      });
      jest.useFakeTimers();
      const grant = gateway.accessUrl(key, 'file-id', 'DOWNLOAD', 'application/pdf');
      const token = new URL(grant.url, 'http://localhost').searchParams.get('token')!;
      expect(await gateway.readLocal('file-id', token)).toMatchObject({ mode: 'DOWNLOAD', bytes });
      expect(await gateway.readLocal('other-id', token)).toBeNull();
      jest.advanceTimersByTime(60_001);
      expect(await gateway.readLocal('file-id', token)).toBeNull();
    } finally {
      jest.useRealTimers();
      const target = resolve(process.cwd(), storageRoot);
      if (relative(resolve(process.cwd(), 'storage'), target).startsWith('test-gateway-'))
        await rm(target, { recursive: true, force: true });
    }
  });

  it('deletes COS objects and treats missing objects as already deleted', async () => {
    const remove = jest.spyOn(COS.prototype, 'deleteObject');
    const gateway = new StorageGateway(config);
    remove.mockResolvedValueOnce({} as never);
    await expect(gateway.delete('uploads/a')).resolves.toBeUndefined();
    expect(remove).toHaveBeenCalledWith(expect.objectContaining({ Key: 'uploads/a' }));
    remove.mockRejectedValueOnce({ statusCode: 404 });
    await expect(gateway.delete('uploads/a')).resolves.toBeUndefined();
    remove.mockRejectedValueOnce({ statusCode: 503 });
    await expect(gateway.delete('uploads/a')).rejects.toMatchObject({ status: 503 });
  });
});
