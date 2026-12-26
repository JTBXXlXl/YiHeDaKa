import { ConfigService } from '@nestjs/config';
import { Prisma, UploadCategory, UploadStatus } from '@prisma/client';
import type { EnvironmentVariables } from '../src/config/environment';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import {
  assertCheckinContent,
  CheckinContentRule,
} from '../src/modules/checkin/checkin-content.policy';
import { FileService } from '../src/modules/file/file.service';
import { FileAccessMode } from '../src/modules/file/file.dto';
import { UploadService } from '../src/modules/file/upload.service';
import { UploadPolicy } from '../src/modules/file/upload.policy';
import { StorageGateway } from '../src/modules/file/storage.gateway';
import { VideoMetadataProbe } from '../src/modules/file/video-metadata.probe';
import { AudioMetadataProbe } from '../src/modules/file/audio-metadata.probe';
import { WechatMediaReviewService } from '../src/modules/file/wechat-media-review.service';

const id = '11111111-1111-4111-8111-111111111111';
const ownerId = '22222222-2222-4222-8222-222222222222';
const readerId = '33333333-3333-4333-8333-333333333333';
const activityId = '44444444-4444-4444-8444-444444444444';
const batchId = '55555555-5555-4555-8555-555555555555';
const config = {
  get: (key: string) =>
    ({
      WECHAT_CONTENT_SAFETY_MODE: 'live',
      UPLOAD_MAX_IMAGE_MB: 10,
      UPLOAD_MAX_AUDIO_MB: 10,
      UPLOAD_MAX_VIDEO_MB: 100,
      UPLOAD_MAX_FILE_MB: 50,
      UPLOAD_MAX_IMAGE_COUNT: 9,
      UPLOAD_MAX_FILE_COUNT: 5,
      UPLOAD_MAX_TOTAL_MB: 100,
      UPLOAD_MAX_VIDEO_DURATION_SEC: 300,
    })[key],
} as unknown as ConfigService<EnvironmentVariables, true>;
const policy = new UploadPolicy(config);
const samples = [
  {
    category: UploadCategory.VIDEO,
    name: 'clip.mp4',
    mime: 'video/mp4',
    prefix: Buffer.from('000000186674797069736f6d', 'hex'),
  },
  {
    category: UploadCategory.DOCUMENT,
    name: 'notes.pdf',
    mime: 'application/pdf',
    prefix: Buffer.from('%PDF-1.7'),
  },
  {
    category: UploadCategory.ARCHIVE,
    name: 'notes.zip',
    mime: 'application/zip',
    prefix: Buffer.from('504b0304', 'hex'),
  },
];
type Sample = (typeof samples)[number];
function fixture(sample: Sample) {
  return {
    id,
    ownerId,
    activityId,
    batchId,
    category: sample.category,
    originalName: sample.name,
    filenameWechatPassedAt: new Date(),
    mimeType: sample.mime,
    sizeBytes: 1024n,
    objectKey: `sealed/${sample.name}`,
    etag: 'sealed-etag',
    status: 'UPLOADED',
    sessionStatus: 'UPLOADED',
    auditStatus: 'PASSED',
    deletedAt: null as Date | null,
    uploadedAt: new Date(),
    audioDurationMs: null,
  };
}
type File = ReturnType<typeof fixture>;
function setup(sample = samples[0], overrides: Partial<File> = {}) {
  const file = { ...fixture(sample), ...overrides };
  // Stub only persistence and storage. No PrismaClient, network or business objects.
  const query = jest.fn().mockResolvedValue([file]);
  const storage = {
    head: jest.fn().mockResolvedValue({
      sizeBytes: Number(file.sizeBytes),
      mimeType: file.mimeType,
      etag: file.etag,
    }),
    prefix: jest.fn().mockResolvedValue(sample.prefix),
    accessUrl: jest.fn().mockReturnValue({
      url: '/test-only-private-download',
      expiresAt: new Date(Date.now() + 60_000),
    }),
  };
  const service = new FileService(
    { $queryRaw: query } as unknown as PrismaService,
    storage as unknown as StorageGateway,
    policy,
    {} as AuditService,
    config,
  );
  const tx = { $queryRaw: query } as unknown as Prisma.TransactionClient;
  return { file, service, storage, query, tx };
}

describe('live attachment upload/bind/access contract (in-memory dependencies)', () => {
  it.each(samples)(
    'accepts supported $category at upload and binding, and issues an authorized download without a WeChat media result',
    async (sample) => {
      const { file, service, storage, query, tx } = setup(sample);
      expect(
        policy.validate({
          activityId,
          batchId,
          category: sample.category,
          originalName: sample.name,
          mimeType: sample.mime,
          sizeBytes: 1024,
        }),
      ).toMatchObject({ mimeType: sample.mime });
      await service.assertBindable(tx, [id], activityId, ownerId, batchId);
      expect(storage.head).toHaveBeenCalledTimes(1);
      expect(storage.prefix).toHaveBeenCalledTimes(1);

      const content: CheckinContentRule = {
        text: { enabled: false, required: false },
        image: { enabled: false, required: false },
        file: { enabled: true, required: false, maxCount: 5 },
        video: { enabled: true, required: false, maxCount: 1 },
        minimumContentTypes: 1,
      };
      expect(() => assertCheckinContent(content, null, false, [file])).not.toThrow();
      // The caller owns the transaction that changes UPLOADED to BOUND. Here the read
      // authorization query is stubbed as granted; SQL/transaction authorization is not proved by this test.
      query.mockResolvedValue([{ ...file, status: 'BOUND' }]);
      await expect(service.access(id, readerId, FileAccessMode.DOWNLOAD)).resolves.toMatchObject({
        mode: 'DOWNLOAD',
      });
      expect(query).toHaveBeenCalledTimes(2); // No extra WeChat PASSED lookup for skipped categories.
      expect(storage.accessUrl).toHaveBeenCalledTimes(1);
    },
  );

  it.each(samples)(
    'completes $category as PASSED and does not submit it to WeChat media review',
    async (sample) => {
      const file = fixture(sample);
      const session = {
        ...file,
        id,
        bucket: 'test-only',
        status: UploadStatus.PENDING,
        expiresAt: new Date(Date.now() + 60_000),
      };
      const insert = jest
        .fn<Promise<number>, [TemplateStringsArray, ...unknown[]]>()
        .mockResolvedValue(1);
      const tx = {
        $queryRaw: jest.fn().mockResolvedValue([]),
        $executeRaw: insert,
        uploadSession: {
          findUniqueOrThrow: jest.fn().mockResolvedValue(session),
          update: jest.fn().mockResolvedValue({ ...session, status: UploadStatus.UPLOADED }),
        },
        activity: {
          findUnique: jest.fn().mockResolvedValue({
            id: activityId,
            type: 'CHECKIN',
            status: 'PUBLISHED',
            group: null,
          }),
        },
        activityMember: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) },
        file: { findUnique: jest.fn().mockResolvedValue({ id }) },
        videoProcessingJob: {
          findUnique: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({}),
        },
      };
      const db = {
        uploadSession: { findUnique: jest.fn().mockResolvedValue(session) },
        file: { findUnique: jest.fn().mockResolvedValue(file) },
        $executeRaw: jest.fn(),
        $transaction: jest.fn((fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
      };
      const storage = {
        isLocal: () => false,
        head: jest
          .fn()
          .mockResolvedValue({ sizeBytes: 1024, mimeType: sample.mime, etag: file.etag }),
        seal: jest.fn().mockResolvedValue({
          objectKey: file.objectKey,
          sizeBytes: 1024,
          mimeType: sample.mime,
          etag: file.etag,
        }),
        prefix: jest.fn().mockResolvedValue(sample.prefix),
        delete: jest.fn(),
        safetyReviewUrl: jest.fn(),
      };
      const safety = { requestMediaReview: jest.fn() };
      const review = new WechatMediaReviewService(
        db as unknown as PrismaService,
        storage as unknown as StorageGateway,
        safety as unknown as ContentSafetyService,
        {} as AuditService,
      );
      const audit = { write: jest.fn().mockResolvedValue(undefined) };
      const outbox = { enqueue: jest.fn().mockResolvedValue(undefined) };
      const service = new UploadService(
        db as unknown as PrismaService,
        policy,
        storage as unknown as StorageGateway,
        {
          probe: jest.fn().mockResolvedValue({ durationMs: 1000 }),
        } as unknown as VideoMetadataProbe,
        {} as AudioMetadataProbe,
        audit as unknown as AuditService,
        outbox as unknown as OutboxService,
        safety as unknown as ContentSafetyService,
        review,
        config,
      );
      await expect(service.complete(id, ownerId, 'test-request')).resolves.toMatchObject({
        status: 'UPLOADED',
        fileId: id,
      });
      const fileInsert = insert.mock.calls.find((call) =>
        String(call[0]).includes('INSERT INTO files'),
      );
      expect(fileInsert).toBeDefined();
      expect(fileInsert!.slice(1)).toContain('PASSED');
      expect(fileInsert!.slice(1)).not.toContain('PENDING');
      expect(safety.requestMediaReview).not.toHaveBeenCalled();
      expect(storage.safetyReviewUrl).not.toHaveBeenCalled();
      expect(storage.delete).not.toHaveBeenCalled();
    },
  );

  it.each([
    { ownerId: readerId },
    { activityId: readerId },
    { batchId: readerId },
    { status: 'BOUND' },
    { status: 'BLOCKED' },
    { status: 'DELETING' },
    { sessionStatus: 'CANCELED' },
    { auditStatus: 'REJECTED' },
    { deletedAt: new Date() },
  ])('still rejects ineligible skipped attachments: %j', async (overrides) => {
    const { service, tx, storage } = setup(samples[0], overrides);
    await expect(
      service.assertBindable(tx, [id], activityId, ownerId, batchId),
    ).rejects.toMatchObject({ status: 404 });
    expect(storage.head).not.toHaveBeenCalled();
  });

  it.each(['size', 'mime', 'etag', 'prefix', 'missing'])(
    'still rejects a skipped attachment with mismatched object %s',
    async (mismatch) => {
      const { service, tx, storage } = setup();
      if (mismatch === 'prefix') storage.prefix.mockResolvedValue(Buffer.from('not a video'));
      else
        storage.head.mockResolvedValue(
          mismatch === 'missing'
            ? null
            : {
                sizeBytes: mismatch === 'size' ? 1025 : 1024,
                mimeType: mismatch === 'mime' ? 'application/pdf' : 'video/mp4',
                etag: mismatch === 'etag' ? 'different-etag' : 'sealed-etag',
              },
        );
      await expect(
        service.assertBindable(tx, [id], activityId, ownerId, batchId),
      ).rejects.toMatchObject({ status: 409 });
    },
  );

  it('does not bypass activity content restrictions', async () => {
    const { file, service, tx } = setup();
    await service.assertBindable(tx, [id], activityId, ownerId, batchId);
    expect(() =>
      assertCheckinContent(
        {
          text: { enabled: true, required: false },
          image: { enabled: false, required: false },
          file: { enabled: false, required: false },
          video: { enabled: false, required: false },
          minimumContentTypes: 1,
        },
        'text',
        false,
        [file],
      ),
    ).toThrow('附件不符合活动规则');
  });

  it.each(['PENDING', 'REJECTED'])(
    'does not expose skipped media with audit %s to another user',
    async (auditStatus) => {
      const { service, storage } = setup(samples[0], { auditStatus });
      await expect(service.access(id, readerId, FileAccessMode.DOWNLOAD)).rejects.toMatchObject({
        status: 404,
      });
      expect(storage.accessUrl).not.toHaveBeenCalled();
    },
  );

  it('does not issue a download without an authorized file relation', async () => {
    const { service, query, storage } = setup();
    query.mockResolvedValue([]);
    await expect(service.access(id, readerId, FileAccessMode.DOWNLOAD)).rejects.toMatchObject({
      status: 404,
    });
    expect(storage.head).not.toHaveBeenCalled();
    expect(storage.accessUrl).not.toHaveBeenCalled();
  });

  it('keeps ZIP download-only instead of enabling preview', async () => {
    const { service, storage } = setup(samples[2]);
    await expect(service.access(id, ownerId, FileAccessMode.PREVIEW)).rejects.toMatchObject({
      status: 409,
    });
    expect(storage.accessUrl).not.toHaveBeenCalled();
  });
});
