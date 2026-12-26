import { ConfigService } from '@nestjs/config';
import { FileService } from '../src/modules/file/file.service';
import { PrismaService } from '../src/database/prisma.service';
import { StorageGateway } from '../src/modules/file/storage.gateway';
import { UploadPolicy } from '../src/modules/file/upload.policy';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import type { EnvironmentVariables } from '../src/config/environment';

const media = (category: string, sizeBytes: bigint, deletedAt: Date | null = null) => ({
  category,
  sizeBytes,
  deletedAt,
});

const service = (mode: 'live' | 'off') =>
  new FileService(
    {} as PrismaService,
    {} as StorageGateway,
    {} as UploadPolicy,
    {} as AuditService,
    { get: jest.fn().mockReturnValue(mode) } as unknown as ConfigService<
      EnvironmentVariables,
      true
    >,
  );

describe('M8 retained attachment policy', () => {
  it('allows supported historical image and audio within the live size limit', () => {
    expect(() =>
      service('live').assertRetainedMediaSupported([
        media('IMAGE', 10n * 1024n * 1024n),
        media('AUDIO', 100n),
      ]),
    ).not.toThrow();
  });

  it.each([
    ['VIDEO', 100n],
    ['DOCUMENT', 100n],
    ['ARCHIVE', 100n],
  ])('allows retained %s attachments that skip WeChat media review', (category, sizeBytes) => {
    expect(() =>
      service('live').assertRetainedMediaSupported([media(category, sizeBytes)]),
    ).not.toThrow();
  });

  it.each([
    ['IMAGE', 10n * 1024n * 1024n + 1n],
    ['AUDIO', 10n * 1024n * 1024n + 1n],
  ])('rejects retained oversized %s in live mode', (category, sizeBytes) => {
    expect(() =>
      service('live').assertRetainedMediaSupported([media(category, sizeBytes)]),
    ).toThrow();
  });

  it('does not copy an attachment already entering deletion, in any mode', () => {
    expect(() =>
      service('off').assertRetainedMediaSupported([media('IMAGE', 100n, new Date())]),
    ).toThrow();
  });
});
