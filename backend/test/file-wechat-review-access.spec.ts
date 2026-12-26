import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { EnvironmentVariables } from '../src/config/environment';
import { FileService } from '../src/modules/file/file.service';
import { StorageGateway } from '../src/modules/file/storage.gateway';
import { UploadPolicy } from '../src/modules/file/upload.policy';

describe('file access after WeChat media review', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const ownerId = '22222222-2222-4222-8222-222222222222';
  const readerId = '33333333-3333-4333-8333-333333333333';
  const file = {
    id,
    ownerId,
    objectKey: 'sealed/file.png',
    etag: 'etag-1',
    auditStatus: 'PASSED',
    status: 'BOUND',
    deletedAt: null as Date | null,
    sizeBytes: 100n,
    originalName: '历史原名.png',
    filenameWechatPassedAt: null as Date | null,
    category: 'IMAGE',
  };

  function setup(reviewRows: Array<{ id: string }>, overrides: Partial<typeof file> = {}) {
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ ...file, ...overrides }])
      .mockResolvedValueOnce(reviewRows);
    const service = new FileService(
      { $queryRaw: query } as unknown as PrismaService,
      {} as StorageGateway,
      {} as UploadPolicy,
      {} as AuditService,
      { get: () => 'live' } as unknown as ConfigService<EnvironmentVariables, true>,
    );
    return { service, query };
  }

  it('hides a legacy manually passed file from another user', async () => {
    const { service, query } = setup([]);
    await expect(service.metadata(id, readerId)).rejects.toMatchObject({ status: 404 });
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('allows another user after a matching WeChat pass', async () => {
    const { service } = setup([{ id }]);
    await expect(service.metadata(id, readerId)).resolves.toMatchObject({
      id,
      originalName: '图片附件',
    });
  });

  it('keeps the owner able to inspect a legacy file', async () => {
    const { service, query } = setup([]);
    await expect(service.metadata(id, ownerId)).resolves.toMatchObject({ id });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('hides a deleting file from its owner before metadata or links are issued', async () => {
    const { service, query } = setup([], { deletedAt: new Date() });
    await expect(service.metadata(id, ownerId)).rejects.toMatchObject({ status: 404 });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('rejects binding an oversized image in live mode before reading storage', async () => {
    const storage = { head: jest.fn() };
    const service = new FileService(
      {} as PrismaService,
      storage as unknown as StorageGateway,
      {} as UploadPolicy,
      {} as AuditService,
      { get: () => 'live' } as unknown as ConfigService<EnvironmentVariables, true>,
    );
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([
        {
          ...file,
          activityId: id,
          batchId: id,
          category: 'IMAGE',
          sizeBytes: 10n * 1024n * 1024n + 1n,
          sessionStatus: 'UPLOADED',
          status: 'UPLOADED',
        },
      ]),
    } as unknown as Prisma.TransactionClient;
    await expect(service.assertBindable(tx, [id], id, ownerId, id)).rejects.toMatchObject({
      status: 409,
    });
    expect(storage.head).not.toHaveBeenCalled();
  });

  it('rejects binding a deleting image before reading storage', async () => {
    const storage = { head: jest.fn() };
    const service = new FileService(
      {} as PrismaService,
      storage as unknown as StorageGateway,
      {} as UploadPolicy,
      {} as AuditService,
      { get: () => 'live' } as unknown as ConfigService<EnvironmentVariables, true>,
    );
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([
        {
          ...file,
          deletedAt: new Date(),
          activityId: id,
          batchId: id,
          sessionStatus: 'UPLOADED',
          status: 'UPLOADED',
        },
      ]),
    } as unknown as Prisma.TransactionClient;
    await expect(service.assertBindable(tx, [id], id, ownerId, id)).rejects.toMatchObject({
      status: 404,
    });
    expect(storage.head).not.toHaveBeenCalled();
  });

  it('rejects binding a REJECTED image as not found before reading storage', async () => {
    const storage = { head: jest.fn() };
    const service = new FileService(
      {} as PrismaService,
      storage as unknown as StorageGateway,
      {} as UploadPolicy,
      {} as AuditService,
      { get: () => 'off' } as unknown as ConfigService<EnvironmentVariables, true>,
    );
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([
        {
          ...file,
          auditStatus: 'REJECTED',
          activityId: id,
          batchId: id,
          sessionStatus: 'UPLOADED',
          status: 'UPLOADED',
        },
      ]),
    } as unknown as Prisma.TransactionClient;
    await expect(service.assertBindable(tx, [id], id, ownerId, id)).rejects.toMatchObject({
      status: 404,
    });
    expect(storage.head).not.toHaveBeenCalled();
  });
});
