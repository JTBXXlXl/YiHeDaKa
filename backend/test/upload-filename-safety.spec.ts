import { UploadCategory, UploadStatus } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { AudioMetadataProbe } from '../src/modules/file/audio-metadata.probe';
import { StorageGateway } from '../src/modules/file/storage.gateway';
import { UploadPolicy } from '../src/modules/file/upload.policy';
import { UploadService } from '../src/modules/file/upload.service';
import { acceptMediaReview } from './content-safety.stub';
import { VideoMetadataProbe } from '../src/modules/file/video-metadata.probe';
import { EnvironmentVariables } from '../src/config/environment';
import { UploadController } from '../src/modules/file/upload.controller';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';
import type { RequestWithId } from '../src/common/http/request-id.middleware';
import { AppException } from '../src/common/errors/app.exception';
import { ErrorCode } from '../src/common/errors/error-codes';

describe('upload filename content safety', () => {
  const input = {
    batchId: '11111111-1111-4111-8111-111111111111',
    category: UploadCategory.IMAGE,
    originalName: '用户填写的文件名.png',
    mimeType: 'image/png',
    sizeBytes: 1024,
  };
  const userId = '22222222-2222-4222-8222-222222222222';

  function setup(existing: { requestHash: string } | null) {
    const preliminary = jest.fn().mockResolvedValue(existing);
    const transaction = jest.fn();
    const safety = { assertTextAllowed: jest.fn() };
    const service = new UploadService(
      {
        uploadSession: { findUnique: preliminary },
        $transaction: transaction,
      } as unknown as PrismaService,
      { validate: () => ({ extension: 'png', mimeType: 'image/png' }) } as unknown as UploadPolicy,
      {} as StorageGateway,
      {} as VideoMetadataProbe,
      {} as AudioMetadataProbe,
      {} as AuditService,
      {} as OutboxService,
      safety as unknown as ContentSafetyService,
      acceptMediaReview,
    );
    return { service, safety, transaction };
  }

  it('rejects a new unsafe filename before writing a session', async () => {
    const { service, safety, transaction } = setup(null);
    safety.assertTextAllowed.mockRejectedValue(new Error('risky'));
    await expect(service.create(input, userId, 'stablekey', 'request')).rejects.toThrow('risky');
    expect(safety.assertTextAllowed).toHaveBeenCalledWith(
      userId,
      3,
      input.originalName,
      expect.objectContaining({
        kind: 'UPLOAD_INTENT',
        snapshot: { ...input, requestKey: 'stablekey' },
      }),
    );
    expect(transaction).not.toHaveBeenCalled();
  });

  it('does not review a filename for an inaccessible activity', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      activity: { findUnique: jest.fn().mockResolvedValue(null) },
      activityMember: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const transaction = jest.fn((fn: (client: typeof tx) => Promise<unknown>) => fn(tx));
    const safety = { assertTextAllowed: jest.fn() };
    const service = new UploadService(
      {
        uploadSession: { findUnique: jest.fn().mockResolvedValue(null) },
        $transaction: transaction,
      } as unknown as PrismaService,
      { validate: () => ({ extension: 'png', mimeType: 'image/png' }) } as unknown as UploadPolicy,
      {} as StorageGateway,
      {} as VideoMetadataProbe,
      {} as AudioMetadataProbe,
      {} as AuditService,
      {} as OutboxService,
      safety as unknown as ContentSafetyService,
      acceptMediaReview,
    );
    await expect(
      service.create(
        { ...input, activityId: '33333333-3333-4333-8333-333333333333' },
        userId,
        'stablekey',
        'request',
      ),
    ).rejects.toMatchObject({ status: 404 });
    expect(safety.assertTextAllowed).not.toHaveBeenCalled();
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it('returns an existing idempotent result without repeating filename review', async () => {
    const requestHash = createHash('sha256')
      .update(
        JSON.stringify([
          undefined,
          input.batchId,
          input.category,
          input.originalName,
          input.mimeType,
          input.sizeBytes,
        ]),
      )
      .digest('hex');
    const session = {
      id: '33333333-3333-4333-8333-333333333333',
      status: UploadStatus.UPLOADED,
      objectKey: 'sealed/file.png',
      expiresAt: new Date(Date.now() + 60_000),
      requestHash,
    };
    const { service, safety, transaction } = setup(session);
    transaction.mockImplementation((fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        $queryRaw: jest.fn(),
        uploadSession: { findUnique: jest.fn().mockResolvedValue(session) },
      }),
    );
    safety.assertTextAllowed.mockRejectedValue(new Error('unavailable'));
    await expect(service.create(input, userId, 'stablekey', 'request')).resolves.toMatchObject({
      id: session.id,
    });
    expect(safety.assertTextAllowed).not.toHaveBeenCalled();
  });

  it.each(['live', 'sandbox'] as const)(
    'stores filename review provenance only after a %s mode pass',
    async (mode) => {
      const createdAt = new Date(Date.now() + 60_000);
      const create = jest
        .fn()
        .mockImplementation(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({ ...data, status: UploadStatus.PENDING, expiresAt: createdAt }),
        );
      const tx = {
        $queryRaw: jest.fn(),
        uploadSession: {
          findUnique: jest.fn().mockResolvedValue(null),
          findMany: jest.fn().mockResolvedValue([]),
          create,
        },
      };
      const safety = { assertTextAllowed: jest.fn().mockResolvedValue(undefined) };
      const service = new UploadService(
        {
          uploadSession: { findUnique: jest.fn().mockResolvedValue(null) },
          $transaction: jest.fn((run: (client: typeof tx) => Promise<unknown>) => run(tx)),
        } as unknown as PrismaService,
        {
          validate: () => ({ extension: 'png', mimeType: 'image/png' }),
          maxCount: () => 9,
          maxTotalBytes: () => 10_000_000,
        } as unknown as UploadPolicy,
        {
          bucket: () => 'test-bucket',
          issue: jest.fn().mockResolvedValue({ url: 'https://example.test/upload' }),
        } as unknown as StorageGateway,
        {} as VideoMetadataProbe,
        {} as AudioMetadataProbe,
        { write: jest.fn() } as unknown as AuditService,
        { enqueue: jest.fn() } as unknown as OutboxService,
        safety as unknown as ContentSafetyService,
        acceptMediaReview,
        { get: () => mode } as unknown as ConfigService<EnvironmentVariables, true>,
      );
      await service.create(input, userId, 'stablekey', 'request');
      expect(safety.assertTextAllowed).toHaveBeenCalledTimes(1);
      const calls = create.mock.calls as unknown as Array<
        [{ data: { filenameWechatPassedAt: Date | null } }]
      >;
      const stamp = calls[0][0].data.filenameWechatPassedAt;
      if (mode === 'live') expect(stamp).toBeInstanceOf(Date);
      else expect(stamp).toBeNull();
    },
  );
});

describe('M8 upload intent edit and retry', () => {
  const userId = '22222222-2222-4222-8222-222222222222';
  const draftId = '33333333-3333-4333-8333-333333333333';
  const requestKey = 'stablekey';
  const input = {
    batchId: '11111111-1111-4111-8111-111111111111',
    category: UploadCategory.IMAGE,
    originalName: '修改后文件名.png',
    mimeType: 'image/png',
    sizeBytes: 1024,
  };
  const request = { authUser: { id: userId }, requestId: 'req' } as RequestWithId;

  it('preserves the original request key across edit and retry', async () => {
    const detail = jest.fn().mockResolvedValue({
      kind: 'UPLOAD_INTENT',
      targetId: null,
      snapshot: { ...input, requestKey },
      updatedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    });
    const drafts = { detail, replaceUploadIntent: jest.fn() };
    const uploads = {
      assertCanStart: jest.fn(),
      create: jest.fn().mockResolvedValue({ id: 'session' }),
    };
    const controller = new UploadController(
      uploads as unknown as UploadService,
      {} as StorageGateway,
      drafts as unknown as ContentSafetyDraftService,
    );
    await controller.editDraft({ draftId }, input, request);
    expect(drafts.replaceUploadIntent).toHaveBeenCalledWith(userId, draftId, null, {
      ...input,
      requestKey,
    });
    await controller.retryDraft({ draftId }, request);
    expect(uploads.create).toHaveBeenCalledWith(
      input,
      userId,
      requestKey,
      'req',
      expect.objectContaining({ id: draftId }),
    );
  });

  it('rejects an upload intent whose activity target does not match its snapshot', async () => {
    const uploads = { create: jest.fn() };
    const drafts = {
      detail: jest.fn().mockResolvedValue({
        kind: 'UPLOAD_INTENT',
        targetId: draftId,
        snapshot: { ...input, requestKey },
      }),
    };
    const controller = new UploadController(
      uploads as unknown as UploadService,
      {} as StorageGateway,
      drafts as unknown as ContentSafetyDraftService,
    );
    await expect(controller.retryDraft({ draftId }, request)).rejects.toMatchObject({
      status: 404,
    });
    expect(uploads.create).not.toHaveBeenCalled();
  });

  it('keeps the draft when filename review rejects a retry', async () => {
    const transaction = jest.fn();
    const reject = new AppException(ErrorCode.CONTENT_REJECTED, '内容未通过安全审核', 400);
    const safety = { assertTextAllowed: jest.fn().mockRejectedValue(reject) };
    const service = new UploadService(
      {
        uploadSession: { findUnique: jest.fn().mockResolvedValue(null) },
        $transaction: transaction,
      } as unknown as PrismaService,
      { validate: () => ({ extension: 'png', mimeType: 'image/png' }) } as unknown as UploadPolicy,
      {} as StorageGateway,
      {} as VideoMetadataProbe,
      {} as AudioMetadataProbe,
      {} as AuditService,
      {} as OutboxService,
      safety as unknown as ContentSafetyService,
      acceptMediaReview,
    );
    await expect(
      service.create(input, userId, requestKey, 'req', {
        id: draftId,
        updatedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      }),
    ).rejects.toMatchObject({ response: { details: { draftId, draftSaved: true } } });
    expect(transaction).not.toHaveBeenCalled();
    expect(safety.assertTextAllowed).toHaveBeenCalledWith(userId, 3, input.originalName, undefined);
  });

  it('rejects a stale draft version before creating an upload session', async () => {
    const tx = {
      $queryRaw: jest.fn(),
      $executeRaw: jest.fn().mockResolvedValue(0),
      uploadSession: { create: jest.fn() },
    };
    const db = {
      uploadSession: { findUnique: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn((fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    } as unknown as PrismaService;
    const service = new UploadService(
      db,
      { validate: () => ({ extension: 'png', mimeType: 'image/png' }) } as unknown as UploadPolicy,
      {} as StorageGateway,
      {} as VideoMetadataProbe,
      {} as AudioMetadataProbe,
      {} as AuditService,
      {} as OutboxService,
      {
        assertTextAllowed: jest.fn().mockResolvedValue(undefined),
      } as unknown as ContentSafetyService,
      acceptMediaReview,
    );
    await expect(
      service.create(input, userId, requestKey, 'req', {
        id: draftId,
        updatedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(tx.uploadSession.create).not.toHaveBeenCalled();
  });

  it('consumes the draft in the same transaction as session creation', async () => {
    const expiresAt = new Date(Date.now() + 60_000);
    const create = jest
      .fn()
      .mockImplementation(({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({ ...data, status: UploadStatus.PENDING, expiresAt }),
      );
    const tx = {
      $queryRaw: jest.fn(),
      $executeRaw: jest.fn().mockResolvedValue(1),
      uploadSession: {
        findUnique: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        create,
      },
    };
    const db = {
      uploadSession: { findUnique: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn((fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    } as unknown as PrismaService;
    const storage = {
      bucket: () => 'test-bucket',
      issue: jest.fn().mockResolvedValue({ url: 'https://example.test/upload' }),
    } as unknown as StorageGateway;
    const service = new UploadService(
      db,
      {
        validate: () => ({ extension: 'png', mimeType: 'image/png' }),
        maxCount: () => 9,
        maxTotalBytes: () => 10_000_000,
      } as unknown as UploadPolicy,
      storage,
      {} as VideoMetadataProbe,
      {} as AudioMetadataProbe,
      { write: jest.fn() } as unknown as AuditService,
      { enqueue: jest.fn() } as unknown as OutboxService,
      {
        assertTextAllowed: jest.fn().mockResolvedValue(undefined),
      } as unknown as ContentSafetyService,
      acceptMediaReview,
    );
    await expect(
      service.create(input, userId, requestKey, 'req', {
        id: draftId,
        updatedAt: new Date(),
        expiresAt,
      }),
    ).resolves.toMatchObject({ status: UploadStatus.PENDING });
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(1);
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      create.mock.invocationCallOrder[0],
    );
  });
});
