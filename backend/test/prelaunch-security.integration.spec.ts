import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';
import { PrismaClient } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../src/config/environment';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { FileReviewService } from '../src/modules/file/file-review.service';
import { StorageGateway } from '../src/modules/file/storage.gateway';
import { UploadPolicy } from '../src/modules/file/upload.policy';
import { UploadService } from '../src/modules/file/upload.service';
import { acceptMediaReview } from './content-safety.stub';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { VideoMetadataProbe } from '../src/modules/file/video-metadata.probe';
import { AudioMetadataProbe } from '../src/modules/file/audio-metadata.probe';
import { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';
import { PlatformRoleService } from '../src/modules/platform/platform-role.service';
import { RedisThrottlerStorage } from '../src/common/http/redis-throttler.storage';
import { FileService } from '../src/modules/file/file.service';
import { FileAccessMode } from '../src/modules/file/file.dto';

const isolated = process.env.EASYHE_PRELAUNCH_ISOLATED === '1';
(isolated ? describe : describe.skip)('prelaunch real database security', () => {
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const audit = new AuditService(client),
    outbox = new OutboxService(client);
  const root = `storage/test-prelaunch-integration-${randomUUID()}`;
  const values: Record<string, string | number> = {
    COS_MODE: 'local',
    LOCAL_STORAGE_ROOT: root,
    UPLOAD_MAX_IMAGE_MB: 10,
    UPLOAD_MAX_FILE_MB: 50,
    UPLOAD_MAX_IMAGE_COUNT: 9,
    UPLOAD_MAX_FILE_COUNT: 5,
    UPLOAD_MAX_TOTAL_MB: 100,
    UPLOAD_MAX_VIDEO_MB: 100,
    UPLOAD_MAX_VIDEO_DURATION_SEC: 300,
    UPLOAD_MAX_AUDIO_MB: 10,
  };
  const config = { get: (key: string) => values[key] } as ConfigService<EnvironmentVariables, true>;
  const storage = new StorageGateway(config);
  const roles = new PlatformRoleService(client, audit);
  const files = new FileService(client, storage, new UploadPolicy(config), audit);
  const reviews = new FileReviewService(client, roles, storage, audit, outbox);
  const uploads = new UploadService(
    client,
    new UploadPolicy(config),
    storage,
    new VideoMetadataProbe(storage),
    new AudioMetadataProbe(storage, new VideoMetadataProbe(storage)),
    audit,
    outbox,
    { assertTextAllowed: jest.fn() } as unknown as ContentSafetyService,
    acceptMediaReview,
  );
  const owner = randomUUID(),
    moderator = randomUUID(),
    outsider = randomUUID();
  let fileId: string;
  const png = Buffer.from('89504e470d0a1a0a00000000', 'hex');

  beforeAll(async () => {
    if (!/^\/easyhe_prelaunch_[a-f0-9]{12}$/.test(new URL(process.env.DATABASE_URL!).pathname))
      throw new Error('Requires isolated database');
    const redisPort = Number(process.env.REDIS_PORT);
    if (
      process.env.REDIS_HOST !== '127.0.0.1' ||
      !Number.isInteger(redisPort) ||
      redisPort < 1 ||
      redisPort > 65535
    )
      throw new Error('Requires explicit isolated loopback Redis configuration');
    await db.$connect();
    await db.user.createMany({
      data: [owner, moderator, outsider].map((id) => ({ id, openid: id })),
    });
    await db.platformUserRole.create({ data: { userId: moderator, role: 'PLATFORM_MODERATOR' } });
    const session = await uploads.create(
      {
        batchId: randomUUID(),
        category: 'IMAGE',
        originalName: 'sample.png',
        mimeType: 'image/png',
        sizeBytes: png.length,
      },
      owner,
      randomUUID(),
      'create',
    );
    await uploads.receiveLocal(session.id, owner, 'image/png', Readable.from([png]));
    await uploads.complete(session.id, owner, 'complete');
    fileId = (await db.file.findUniqueOrThrow({ where: { uploadSessionId: session.id } })).id;
    await db.file.update({ where: { id: fileId }, data: { status: 'BOUND' } });
    await db.group.create({
      data: {
        ownerId: owner,
        name: '审核封面测试',
        visibility: 'DISCOVERABLE',
        coverFileId: fileId,
      },
    });
  });
  afterAll(async () => {
    await db.$disconnect();
    await rm(resolve(root), { recursive: true, force: true });
  });

  it('keeps uploaded bytes pending, hides public avatars, and rejects an ordinary reviewer', async () => {
    expect((await db.file.findUniqueOrThrow({ where: { id: fileId } })).auditStatus).toBe(
      'PENDING',
    );
    expect((await reviews.pending(moderator, 1, 20)).items.map((f) => f.id)).toContain(fileId);
    const avatars = new AvatarUrlPresenter(client, storage);
    expect(await avatars.present(fileId)).toBeNull();
    await expect(
      files.access(fileId, outsider, FileAccessMode.PREVIEW, 'pending-cover'),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      reviews.review(outsider, fileId, 'PASSED', '检查文件内容合规', 'bad'),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('audits moderator access, passes atomically, and makes the approved avatar available', async () => {
    expect((await reviews.access(moderator, fileId, 'preview')).url).toContain('token=');
    await reviews.review(moderator, fileId, 'PASSED', '检查文件内容合规', 'approved');
    expect(await new AvatarUrlPresenter(client, storage).present(fileId)).toContain('token=');
    expect(
      (await files.access(fileId, outsider, FileAccessMode.PREVIEW, 'approved-cover')).url,
    ).toContain('token=');
    expect(await db.auditLog.count({ where: { targetId: fileId, action: 'FILE_REVIEWED' } })).toBe(
      1,
    );
    expect(
      await db.outboxEvent.count({ where: { aggregateId: fileId, eventType: 'File.Reviewed' } }),
    ).toBe(1);
    await reviews.review(moderator, fileId, 'PASSED', '重复审核同一文件', 'retry');
    expect(await db.auditLog.count({ where: { targetId: fileId, action: 'FILE_REVIEWED' } })).toBe(
      1,
    );
  });

  it('revokes public grants after rejection and does not allow rejected content to pass again', async () => {
    await reviews.review(moderator, fileId, 'REJECTED', '复核发现内容不合规', 'reject');
    expect(await new AvatarUrlPresenter(client, storage).present(fileId)).toBeNull();
    await expect(
      files.access(fileId, outsider, FileAccessMode.PREVIEW, 'rejected-cover'),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      reviews.review(moderator, fileId, 'PASSED', '不能重新通过已拒绝文件', 'again'),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('shares atomic limits between API instances and expires the block', async () => {
    const redisValues: Record<string, string | number> = {
      REDIS_HOST: process.env.REDIS_HOST!,
      REDIS_PORT: Number(process.env.REDIS_PORT),
      REDIS_PASSWORD: '',
      REDIS_DB: Number(process.env.REDIS_DB ?? 0),
      QUEUE_PREFIX: `prelaunch-${randomUUID()}`,
    };
    const redisConfig = { get: (key: string) => redisValues[key] } as ConfigService<
      EnvironmentVariables,
      true
    >;
    const first = new RedisThrottlerStorage(redisConfig),
      second = new RedisThrottlerStorage(redisConfig);
    try {
      const results = await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          (i % 2 ? first : second).increment('same-key', 1000, 3, 1000, 'default'),
        ),
      );
      expect(results.filter((r) => !r.isBlocked)).toHaveLength(3);
      expect(results.filter((r) => r.isBlocked)).toHaveLength(17);
      await new Promise((resolve) => setTimeout(resolve, 1100));
      expect((await first.increment('same-key', 1000, 3, 1000, 'default')).isBlocked).toBe(false);
    } finally {
      first.onModuleDestroy();
      second.onModuleDestroy();
    }
  });

  it('fails closed when shared rate protection is unavailable', async () => {
    const redisValues: Record<string, string | number> = {
      REDIS_HOST: '127.0.0.1',
      REDIS_PORT: 1,
      REDIS_PASSWORD: '',
      REDIS_DB: Number(process.env.REDIS_DB ?? 0),
      QUEUE_PREFIX: 'prelaunch-unavailable',
    };
    const unavailable = new RedisThrottlerStorage({
      get: (key: string) => redisValues[key],
    } as ConfigService<EnvironmentVariables, true>);
    try {
      await expect(unavailable.increment('key', 1000, 3, 1000, 'default')).rejects.toMatchObject({
        status: 503,
      });
    } finally {
      unavailable.onModuleDestroy();
    }
  });
});
