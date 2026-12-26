import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { rm } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { HttpStatus, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ActivityStatus, ActivityType, PrismaClient } from '@prisma/client';
import type { NextFunction, Response } from 'express';
import { ApiExceptionFilter } from '../src/common/http/api-exception.filter';
import { AppException } from '../src/common/errors/app.exception';
import { ErrorCode } from '../src/common/errors/error-codes';
import { ApiResponseInterceptor } from '../src/common/http/api-response.interceptor';
import { API_GLOBAL_PREFIX } from '../src/common/http/api-paths';
import { RequestIdMiddleware, type RequestWithId } from '../src/common/http/request-id.middleware';
import { createValidationPipe } from '../src/common/http/validation.pipe';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { AccessGuard } from '../src/modules/auth/access.guard';
import { StorageGateway } from '../src/modules/file/storage.gateway';
import { UploadController } from '../src/modules/file/upload.controller';
import { UploadPolicy } from '../src/modules/file/upload.policy';
import { UploadService } from '../src/modules/file/upload.service';
import { WechatMediaReviewService } from '../src/modules/file/wechat-media-review.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';
import { VideoMetadataProbe } from '../src/modules/file/video-metadata.probe';
import { AudioMetadataProbe } from '../src/modules/file/audio-metadata.probe';
import { FileController, LocalFileController } from '../src/modules/file/file.controller';
import { FileService } from '../src/modules/file/file.service';
import { makeTestWebmAudio } from './helpers/audio-webm-fixture';
import { makeTestVideo } from './helpers/video-fixture';
import { VideoProcessingService } from '../src/modules/file/video-processing.service';

const db = new PrismaClient();
const testStorageRoot = `storage/test-upload-${randomUUID()}`;
const config = {
  get: (key: string) =>
    key === 'LOCAL_STORAGE_ROOT'
      ? testStorageRoot
      : (
          {
            COS_MODE: 'local',
            UPLOAD_MAX_IMAGE_MB: 10,
            UPLOAD_MAX_FILE_MB: 50,
            UPLOAD_MAX_IMAGE_COUNT: 9,
            UPLOAD_MAX_FILE_COUNT: 5,
            UPLOAD_MAX_TOTAL_MB: 100,
            UPLOAD_MAX_VIDEO_MB: 100,
            UPLOAD_MAX_VIDEO_DURATION_SEC: 300,
            UPLOAD_MAX_AUDIO_MB: 10,
          } as Record<string, string | number>
        )[key],
};
@Module({
  controllers: [UploadController, FileController, LocalFileController],
  providers: [
    UploadService,
    { provide: WechatMediaReviewService, useValue: { submit: () => Promise.resolve() } },
    { provide: ContentSafetyService, useValue: { assertTextAllowed: () => Promise.resolve() } },
    { provide: ContentSafetyDraftService, useValue: {} },
    VideoMetadataProbe,
    AudioMetadataProbe,
    FileService,
    UploadPolicy,
    StorageGateway,
    AuditService,
    OutboxService,
    { provide: PrismaService, useValue: db },
    { provide: ConfigService, useValue: config },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: ApiResponseInterceptor },
  ],
})
class UploadTestModule {}

describe('M3-BE-01 upload API', () => {
  const userId = randomUUID(),
    otherId = randomUUID(),
    activityId = randomUUID(),
    openGroupId = randomUUID(),
    openPlanId = randomUUID(),
    openActivityId = randomUUID(),
    closedActivityId = randomUUID();
  let baseUrl: string,
    close: () => Promise<void>,
    storage: StorageGateway,
    uploads: UploadService,
    fileService: FileService;
  beforeAll(async () => {
    await db.$connect();
    await db.user.createMany({
      data: [
        { id: userId, openid: `upload_${userId}` },
        { id: otherId, openid: `upload_${otherId}` },
      ],
    });
    await db.activity.create({
      data: {
        id: activityId,
        ownerId: userId,
        type: ActivityType.CHECKIN,
        title: '上传测试活动',
        startAt: new Date(),
        status: ActivityStatus.PUBLISHED,
      },
    });
    await db.activityMember.create({ data: { activityId, userId } });
    const module = await Test.createTestingModule({ imports: [UploadTestModule] })
      .overrideGuard(AccessGuard)
      .useValue({
        canActivate: (context: { switchToHttp: () => { getRequest: () => RequestWithId } }) => {
          const request = context.switchToHttp().getRequest();
          const id = request.header('x-test-user');
          if (!id) return false;
          request.authUser = { id, status: 'ACTIVE' };
          return true;
        },
      })
      .compile();
    const app = module.createNestApplication();
    storage = app.get(StorageGateway);
    uploads = app.get(UploadService);
    fileService = app.get(FileService);
    const middleware = new RequestIdMiddleware();
    app.use((req: RequestWithId, res: Response, next: NextFunction) =>
      middleware.use(req, res, next),
    );
    app.useGlobalPipes(createValidationPipe());
    app.setGlobalPrefix(API_GLOBAL_PREFIX);
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
    close = () => app.close();
  });
  afterAll(async () => {
    await close?.();
    const ownedSessions = await db.uploadSession.findMany({
      where: { ownerId: userId },
      select: { id: true },
    });
    const ownedFiles = await db.file.findMany({ where: { ownerId: userId }, select: { id: true } });
    const events = await db.outboxEvent.findMany({
      where: {
        OR: [
          { aggregateType: 'UploadSession', aggregateId: { in: ownedSessions.map((x) => x.id) } },
          { aggregateType: 'File', aggregateId: { in: ownedFiles.map((x) => x.id) } },
        ],
      },
      select: { id: true },
    });
    await db.processedEvent.deleteMany({ where: { eventId: { in: events.map((x) => x.id) } } });
    await db.outboxEvent.deleteMany({ where: { id: { in: events.map((x) => x.id) } } });
    await db.videoProcessingJob.deleteMany({
      where: { fileId: { in: ownedFiles.map((x) => x.id) } },
    });
    await db.auditLog.deleteMany({ where: { actorId: userId, targetType: 'UploadSession' } });
    await db.auditLog.deleteMany({
      where: { targetType: 'File', targetId: { in: ownedFiles.map((x) => x.id) } },
    });
    await db.$executeRaw`DELETE FROM files WHERE owner_id = ${userId}::uuid`;
    await db.fileDeletionJob.deleteMany({
      where: { uploadSessionId: { in: ownedSessions.map((x) => x.id) } },
    });
    await db.uploadStreamLease.deleteMany({ where: { ownerId: userId } });
    await db.uploadSession.deleteMany({ where: { ownerId: userId } });
    await db.activityMember.deleteMany({ where: { activityId } });
    await db.activity.delete({ where: { id: activityId } });
    await db.activity.deleteMany({ where: { id: { in: [openActivityId, closedActivityId] } } });
    await db.plan.deleteMany({ where: { id: openPlanId } });
    await db.groupMember.deleteMany({ where: { groupId: openGroupId } });
    await db.group.deleteMany({ where: { id: openGroupId } });
    await db.user.deleteMany({ where: { id: { in: [userId, otherId] } } });
    await db.$disconnect();
    const target = resolve(process.cwd(), testStorageRoot);
    if (relative(resolve(process.cwd(), 'storage'), target).startsWith('test-upload-'))
      await rm(target, { recursive: true, force: true });
  });

  const post = (path: string, user: string, body?: object, key?: string) =>
    fetch(`${baseUrl}/api/v1/uploads/${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-test-user': user,
        ...(key ? { 'idempotency-key': key } : {}),
      },
      body: JSON.stringify(body ?? {}),
    });
  const input = (batchId: string) => ({
    activityId,
    batchId,
    category: 'IMAGE',
    originalName: 'photo.png',
    mimeType: 'image/png',
    sizeBytes: 8,
  });

  it('does not publish a disconnected or expired local stream', async () => {
    for (const expired of [false, true]) {
      const created = await post('sessions', userId, input(randomUUID()), `lease_${randomUUID()}`);
      expect(created.status).toBe(200);
      const session = (await created.json()) as { data: { id: string; objectKey: string } };
      const id = session.data.id;
      if (expired) {
        await db.uploadSession.update({
          where: { id },
          data: { expiresAt: new Date(Date.now() + 300) },
        });
      }
      const source = Readable.from(
        (async function* () {
          yield Buffer.from('89504e47', 'hex');
          if (expired) {
            await new Promise((resolve) => setTimeout(resolve, 500));
            yield Buffer.from('0d0a1a0a', 'hex');
          } else {
            throw new Error('CLIENT_DISCONNECTED');
          }
        })(),
      );
      await expect(uploads.receiveLocal(id, userId, 'image/png', source)).rejects.toThrow();
      expect(await storage.head(session.data.objectKey)).toBeNull();
      expect(await db.uploadStreamLease.count({ where: { sessionId: id, status: 'ACTIVE' } })).toBe(
        0,
      );
      if (!expired) {
        await uploads.receiveLocal(
          id,
          userId,
          'image/png',
          Readable.from(Buffer.from('89504e470d0a1a0a', 'hex')),
        );
        expect(await storage.head(session.data.objectKey)).toMatchObject({ sizeBytes: 8 });
      }
    }
  });

  it('keeps at most two active local streams per user', async () => {
    const ids: string[] = [];
    for (let index = 0; index < 3; index++) {
      const response = await post('sessions', userId, input(randomUUID()), `slot_${randomUUID()}`);
      expect(response.status).toBe(200);
      ids.push(((await response.json()) as { data: { id: string } }).data.id);
    }
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const stream = () =>
      Readable.from(
        (async function* () {
          yield Buffer.from('89504e47', 'hex');
          await gate;
          yield Buffer.from('0d0a1a0a', 'hex');
        })(),
      );
    const waitFor = async (count: number) => {
      for (let attempt = 0; attempt < 40; attempt++) {
        if (
          (await db.uploadStreamLease.count({ where: { ownerId: userId, status: 'ACTIVE' } })) ===
          count
        )
          return;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      throw new Error('Upload leases did not become active');
    };
    const first = uploads.receiveLocal(ids[0], userId, 'image/png', stream());
    try {
      await waitFor(1);
      const second = uploads.receiveLocal(ids[1], userId, 'image/png', stream());
      try {
        await waitFor(2);
        await expect(
          uploads.receiveLocal(ids[2], userId, 'image/png', stream()),
        ).rejects.toMatchObject({ status: 429 });
      } finally {
        release();
        await second;
      }
    } finally {
      release();
      await first;
    }
  });

  it('keeps one terminal state when completion races cancellation', async () => {
    const created = await post('sessions', userId, input(randomUUID()), `race_${randomUUID()}`);
    expect(created.status).toBe(200);
    const id = ((await created.json()) as { data: { id: string } }).data.id;
    const uploaded = await fetch(`${baseUrl}/api/v1/uploads/local/${id}`, {
      method: 'PUT',
      headers: { 'x-test-user': userId, 'content-type': 'image/png' },
      body: Buffer.from('89504e470d0a1a0a', 'hex'),
    });
    expect(uploaded.status).toBe(200);
    const [completed, canceled] = await Promise.all([
      post(`sessions/${id}/complete`, userId),
      post(`sessions/${id}/cancel`, userId),
    ]);
    expect(canceled.status).toBe(200);
    expect([200, 409]).toContain(completed.status);
    const session = await db.uploadSession.findUniqueOrThrow({ where: { id } });
    expect(session.status).toBe('CANCELED');
    expect(await db.file.count({ where: { uploadSessionId: id } })).toBeLessThanOrEqual(1);
    expect(await db.uploadStreamLease.count({ where: { sessionId: id, status: 'ACTIVE' } })).toBe(
      0,
    );
  });

  it('returns actionable messages at upload size boundaries without exposing other users', async () => {
    const batchId = randomUUID();
    for (const [sizeBytes, message] of [
      [0, '文件大小必须在 1 字节到 100 MiB 之间'],
      [10 * 1024 * 1024 + 1, '文件大小无效或超过 10 MiB 上限'],
    ] as const) {
      const response = await post(
        'sessions',
        userId,
        { ...input(batchId), sizeBytes },
        `size_${randomUUID()}`,
      );
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        code: 'VALIDATION_FAILED',
        message,
      });
    }
    const invisible = await post('sessions', otherId, input(batchId), `other_${randomUUID()}`);
    expect(invisible.status).toBe(404);
    expect(await invisible.json()).toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    expect(await db.uploadSession.count({ where: { ownerId: userId, batchId } })).toBe(0);
    for (const sizeBytes of [1, 10 * 1024 * 1024]) {
      const response = await post(
        'sessions',
        userId,
        { ...input(batchId), sizeBytes },
        `valid_${randomUUID()}`,
      );
      expect(response.status).toBe(200);
    }
    expect(await db.uploadSession.count({ where: { ownerId: userId, batchId } })).toBe(2);
  });

  it('allows a group member to upload before first checkin only when participation is open', async () => {
    await db.group.create({ data: { id: openGroupId, ownerId: userId, name: '上传开放活动测试' } });
    await db.groupMember.create({ data: { groupId: openGroupId, userId } });
    // Retained group activities must belong to a plan after independent-task retirement.
    await db.plan.create({
      data: {
        id: openPlanId,
        groupId: openGroupId,
        creatorId: userId,
        creationKey: randomUUID(),
        creationHash: '0'.repeat(64),
        name: '上传保留计划',
        status: 'PUBLISHED',
        startDate: new Date('2026-01-01'),
      },
    });
    await db.activity.createMany({
      data: [
        {
          id: openActivityId,
          ownerId: userId,
          groupId: openGroupId,
          planId: openPlanId,
          requiredInPlan: false,
          type: ActivityType.CHECKIN,
          title: '开放',
          startAt: new Date(),
          status: ActivityStatus.PUBLISHED,
          openToMembers: true,
        },
        {
          id: closedActivityId,
          ownerId: userId,
          groupId: openGroupId,
          planId: openPlanId,
          requiredInPlan: false,
          type: ActivityType.CHECKIN,
          title: '仅邀请',
          startAt: new Date(),
          status: ActivityStatus.PUBLISHED,
          openToMembers: false,
        },
      ],
    });
    const request = (targetActivityId: string) =>
      post(
        'sessions',
        userId,
        {
          ...input(randomUUID()),
          activityId: targetActivityId,
          category: 'AUDIO',
          originalName: 'recording.webm',
          mimeType: 'audio/webm',
          sizeBytes: 229580,
        },
        `open_${randomUUID()}`,
      );
    expect((await request(openActivityId)).status).toBe(200);
    expect(await db.activityMember.count({ where: { activityId: openActivityId, userId } })).toBe(
      0,
    );
    expect((await request(closedActivityId)).status).toBe(404);
    const outsider = await post(
      'sessions',
      otherId,
      { ...input(randomUUID()), activityId: openActivityId },
      `outsider_${randomUUID()}`,
    );
    expect(outsider.status).toBe(404);
  });

  it('enforces membership, idempotency, content signature and cancellation', async () => {
    const batchId = randomUUID(),
      key = `key_${randomUUID()}`;
    expect((await post('sessions', otherId, input(batchId), key)).status).toBe(404);
    expect(
      (await post('sessions', userId, { ...input(batchId), originalName: '../escape.png' }, key))
        .status,
    ).toBe(400);
    const created = await post('sessions', userId, input(batchId), key);
    expect(created.status).toBe(200);
    const session = (
      (await created.json()) as { data: { id: string; objectKey: string; grant: { mode: string } } }
    ).data;
    expect(session.objectKey).toMatch(
      new RegExp(`^uploads/${userId}/${activityId}/[0-9a-f-]+\\.png$`),
    );
    expect(session.grant.mode).toBe('local');
    const repeat = await post('sessions', userId, input(batchId), key);
    expect(((await repeat.json()) as { data: { id: string } }).data.id).toBe(session.id);
    expect((await post('sessions', userId, { ...input(batchId), sizeBytes: 9 }, key)).status).toBe(
      409,
    );
    expect((await post(`sessions/${session.id}/complete`, userId)).status).toBe(409);
    const fake = await fetch(`${baseUrl}/api/v1/uploads/local/${session.id}`, {
      method: 'PUT',
      headers: { 'x-test-user': userId, 'content-type': 'image/png' },
      body: Buffer.from('notapng!'),
    });
    expect(fake.status).toBe(200);
    expect((await post(`sessions/${session.id}/complete`, userId)).status).toBe(409);
    const valid = await fetch(`${baseUrl}/api/v1/uploads/local/${session.id}`, {
      method: 'PUT',
      headers: { 'x-test-user': userId, 'content-type': 'image/png' },
      body: Buffer.from('89504e470d0a1a0a', 'hex'),
    });
    expect(valid.status).toBe(200);
    expect((await post(`sessions/${session.id}/complete`, userId)).status).toBe(200);
    expect((await post(`sessions/${session.id}/complete`, userId)).status).toBe(200);
    const metadata = await db.$queryRaw<Array<{ owner_id: string; status: string }>>`
      SELECT owner_id, status::text FROM files WHERE upload_session_id = ${session.id}::uuid
    `;
    expect(metadata).toEqual([{ owner_id: userId, status: 'UPLOADED' }]);
    const files = await db.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM files WHERE upload_session_id = ${session.id}::uuid
    `;
    const fileId = files[0].id;
    await expect(
      db.$transaction((tx) =>
        fileService.assertBindable(tx, [fileId], activityId, userId, batchId),
      ),
    ).resolves.toBeUndefined();
    await expect(
      db.$transaction((tx) =>
        fileService.assertBindable(tx, [fileId, fileId], activityId, userId, batchId),
      ),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      db.$transaction((tx) =>
        fileService.assertBindable(tx, [fileId], activityId, otherId, batchId),
      ),
    ).rejects.toMatchObject({ status: 404 });
    const otherMetadata = await fetch(`${baseUrl}/api/v1/files/${fileId}`, {
      headers: { 'x-test-user': otherId },
    });
    expect(otherMetadata.status).toBe(404);
    const ownMetadata = await fetch(`${baseUrl}/api/v1/files/${fileId}`, {
      headers: { 'x-test-user': userId },
    });
    expect(ownMetadata.status).toBe(200);
    expect(JSON.stringify(await ownMetadata.json())).not.toContain(session.objectKey);
    const access = await fetch(`${baseUrl}/api/v1/files/${fileId}/access`, {
      method: 'POST',
      headers: { 'x-test-user': userId, 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'PREVIEW' }),
    });
    expect(access.status).toBe(200);
    const accessUrl = ((await access.json()) as { data: { url: string } }).data.url;
    const preview = await fetch(`${baseUrl}${accessUrl}`);
    expect(preview.status).toBe(200);
    expect(Buffer.from(await preview.arrayBuffer())).toEqual(
      Buffer.from('89504e470d0a1a0a', 'hex'),
    );
    expect((await fetch(`${baseUrl}${accessUrl.replace(fileId, otherId)}`)).status).toBe(404);
    expect((await post(`sessions/${session.id}/cancel`, otherId)).status).toBe(404);
    expect((await post(`sessions/${session.id}/cancel`, userId)).status).toBe(200);
    const canceledFile = await db.$queryRaw<Array<{ status: string }>>`
      SELECT status::text FROM files WHERE upload_session_id = ${session.id}::uuid
    `;
    expect(canceledFile).toEqual([{ status: 'BLOCKED' }]);
    await expect(
      db.$transaction((tx) =>
        fileService.assertBindable(tx, [fileId], activityId, userId, batchId),
      ),
    ).rejects.toMatchObject({ status: 404 });
    expect(
      (
        await fetch(`${baseUrl}/api/v1/files/${fileId}/access`, {
          method: 'POST',
          headers: { 'x-test-user': userId, 'content-type': 'application/json' },
          body: JSON.stringify({ mode: 'PREVIEW' }),
        })
      ).status,
    ).toBe(404);
    expect((await post(`sessions/${session.id}/complete`, userId)).status).toBe(409);
    expect(
      await db.outboxEvent.count({
        where: { aggregateId: session.id, eventType: 'Upload.SessionCompleted' },
      }),
    ).toBe(1);
  });

  it('serializes concurrent creation and enforces the batch image count', async () => {
    const batchId = randomUUID();
    const key = `key_${randomUUID()}`;
    const responses = await Promise.all([
      post('sessions', userId, input(batchId), key),
      post('sessions', userId, input(batchId), key),
    ]);
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    const ids = await Promise.all(
      responses.map(
        async (response) => ((await response.json()) as { data: { id: string } }).data.id,
      ),
    );
    expect(ids[0]).toBe(ids[1]);
    const more = await Promise.all(
      Array.from({ length: 8 }, () =>
        post('sessions', userId, input(batchId), `key_${randomUUID()}`),
      ),
    );
    expect(more.every((response) => response.status === 200)).toBe(true);
    expect((await post('sessions', userId, input(batchId), `key_${randomUUID()}`)).status).toBe(
      409,
    );
    expect(await db.uploadSession.count({ where: { ownerId: userId, batchId } })).toBe(9);
  });

  it('retains a pending session after credential failure and retries with the same key', async () => {
    const key = `key_${randomUUID()}`;
    const batchId = randomUUID();
    const failure = jest
      .spyOn(storage, 'issue')
      .mockRejectedValueOnce(
        new AppException(
          ErrorCode.SERVICE_UNAVAILABLE,
          '存储暂不可用',
          HttpStatus.SERVICE_UNAVAILABLE,
        ),
      );
    expect((await post('sessions', userId, input(batchId), key)).status).toBe(503);
    failure.mockRestore();
    const pending = await db.uploadSession.findUniqueOrThrow({
      where: { ownerId_requestKey: { ownerId: userId, requestKey: key } },
    });
    expect(pending.status).toBe('PENDING');
    const retry = await post('sessions', userId, input(batchId), key);
    expect(retry.status).toBe(200);
    expect(((await retry.json()) as { data: { id: string } }).data.id).toBe(pending.id);
    expect(await db.uploadSession.count({ where: { ownerId: userId, requestKey: key } })).toBe(1);
  });

  it('uploads a video in local parts and verifies its server-side duration', async () => {
    const bytes = makeTestVideo(300_000, true);
    const batchId = randomUUID();
    const body = {
      activityId,
      batchId,
      category: 'VIDEO',
      originalName: 'lesson.mp4',
      mimeType: 'video/mp4',
      sizeBytes: bytes.length,
    };
    const created = await post('sessions', userId, body, `video_${randomUUID()}`);
    expect(created.status).toBe(200);
    const session = (
      (await created.json()) as {
        data: { id: string; grant: { multipart: boolean; partCount: number } };
      }
    ).data;
    expect(session.grant).toMatchObject({ multipart: true, partCount: 2 });
    expect((await post('sessions', userId, body, `video_${randomUUID()}`)).status).toBe(409);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/uploads/local/${session.id}/parts/1`, {
          method: 'PUT',
          headers: { 'x-test-user': otherId },
          body: bytes.subarray(0, 5 * 1024 * 1024),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/uploads/local/${session.id}/parts/1`, {
          method: 'PUT',
          headers: { 'x-test-user': userId },
          body: bytes.subarray(0, 5 * 1024 * 1024),
        })
      ).status,
    ).toBe(200);
    const firstPart = bytes.subarray(0, 5 * 1024 * 1024);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/uploads/local/${session.id}/parts/1`, {
          method: 'PUT',
          headers: { 'x-test-user': userId },
          body: firstPart,
        })
      ).status,
    ).toBe(200);
    const changedPart = Buffer.from(firstPart);
    changedPart[0] ^= 1;
    expect(
      (
        await fetch(`${baseUrl}/api/v1/uploads/local/${session.id}/parts/1`, {
          method: 'PUT',
          headers: { 'x-test-user': userId },
          body: changedPart,
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/uploads/local/${session.id}/parts/2`, {
          method: 'PUT',
          headers: { 'x-test-user': userId },
          body: bytes.subarray(5 * 1024 * 1024),
        })
      ).status,
    ).toBe(200);
    expect((await post(`local/${session.id}/assemble`, userId)).status).toBe(200);
    expect((await post(`sessions/${session.id}/complete`, userId)).status).toBe(200);
    const file = await db.file.findUniqueOrThrow({ where: { uploadSessionId: session.id } });
    expect(file.videoDurationMs).toBe(300_000);
    expect(
      await db.outboxEvent.count({ where: { aggregateId: file.id, eventType: 'Video.Uploaded' } }),
    ).toBe(1);
    const processor = new VideoProcessingService(
      db as PrismaService,
      storage,
      new AuditService(db as PrismaService),
      new OutboxService(db as PrismaService),
    );
    expect(await processor.processDue()).toBe(1);
    expect(
      (await db.videoProcessingJob.findUniqueOrThrow({ where: { fileId: file.id } })).coverStatus,
    ).toBe('READY');
    const cover = await fetch(`${baseUrl}/api/v1/files/${file.id}/cover/access`, {
      method: 'POST',
      headers: { 'x-test-user': userId },
    });
    expect(cover.status).toBe(200);
    const coverUrl = ((await cover.json()) as { data: { url: string } }).data.url;
    const preview = await fetch(`${baseUrl}${coverUrl}`);
    expect(preview.status).toBe(200);
    expect(
      Buffer.from(await preview.arrayBuffer())
        .subarray(0, 8)
        .toString('hex'),
    ).toBe('89504e470d0a1a0a');
  });

  it('rejects video longer than the configured five minutes', async () => {
    const bytes = makeTestVideo(301_000);
    const created = await post(
      'sessions',
      userId,
      {
        activityId,
        batchId: randomUUID(),
        category: 'VIDEO',
        originalName: 'long.mov',
        mimeType: 'video/quicktime',
        sizeBytes: bytes.length,
      },
      `video_${randomUUID()}`,
    );
    expect(created.status).toBe(200);
    const id = ((await created.json()) as { data: { id: string } }).data.id;
    expect(
      (
        await fetch(`${baseUrl}/api/v1/uploads/local/${id}/parts/1`, {
          method: 'PUT',
          headers: { 'x-test-user': userId },
          body: bytes,
        })
      ).status,
    ).toBe(200);
    expect((await post(`local/${id}/assemble`, userId)).status).toBe(200);
    expect((await post(`sessions/${id}/complete`, userId)).status).toBe(409);
    expect(await db.file.count({ where: { uploadSessionId: id } })).toBe(0);
  });

  it('confirms audio duration, enforces batch audio hard cap 5 and issues private short playback', async () => {
    const bytes = makeTestVideo(3_000);
    const batchId = randomUUID();
    const body = {
      activityId,
      batchId,
      category: 'AUDIO',
      originalName: 'voice.m4a',
      mimeType: 'audio/mp4',
      sizeBytes: bytes.length,
    };
    const created = await post('sessions', userId, body, `audio_${randomUUID()}`);
    expect(created.status).toBe(200);
    const session = ((await created.json()) as { data: { id: string; objectKey: string } }).data;
    expect(session.objectKey).toMatch(/\.m4a$/);
    // 同 batch AUDIO 硬顶 5（M9-PM-01 2026-11-24）；第 2 个应成功，第 6 个拒绝。
    expect((await post('sessions', userId, body, `audio_${randomUUID()}`)).status).toBe(200);
    for (let i = 0; i < 3; i++) {
      expect((await post('sessions', userId, body, `audio_${randomUUID()}`)).status).toBe(200);
    }
    expect((await post('sessions', userId, body, `audio_${randomUUID()}`)).status).toBe(409);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/uploads/local/${session.id}`, {
          method: 'PUT',
          headers: { 'x-test-user': userId, 'content-type': 'audio/mp4' },
          body: bytes,
        })
      ).status,
    ).toBe(200);
    expect((await post(`sessions/${session.id}/complete`, userId)).status).toBe(200);
    const file = await db.file.findUniqueOrThrow({ where: { uploadSessionId: session.id } });
    expect(file.audioDurationMs).toBe(3_000);
    await expect(
      db.$transaction((tx) =>
        fileService.assertBindable(tx, [file.id], activityId, userId, batchId),
      ),
    ).resolves.toBeUndefined();
    const access = await fetch(`${baseUrl}/api/v1/files/${file.id}/access`, {
      method: 'POST',
      headers: { 'x-test-user': userId, 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'PREVIEW' }),
    });
    expect(access.status).toBe(200);
    const url = ((await access.json()) as { data: { url: string } }).data.url;
    expect((await fetch(`${baseUrl}${url}`)).status).toBe(200);
    expect(
      await db.auditLog.count({
        where: { action: 'AUDIO_ACCESS_GRANTED', targetId: file.id, actorId: userId },
      }),
    ).toBe(1);
    const short = storage.accessUrl(
      session.objectKey,
      file.id,
      'PREVIEW',
      file.mimeType,
      new Date(Date.now() + 40),
    );
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect((await fetch(`${baseUrl}${short.url}`)).status).toBe(404);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/files/${file.id}/access`, {
          method: 'POST',
          headers: { 'x-test-user': otherId, 'content-type': 'application/json' },
          body: JSON.stringify({ mode: 'PREVIEW' }),
        })
      ).status,
    ).toBe(404);
  });

  it('rejects invalid audio MIME, size and server-detected duration', async () => {
    const badKey = await post(
      'sessions',
      userId,
      {
        activityId,
        batchId: randomUUID(),
        category: 'AUDIO',
        originalName: '../voice.m4a',
        mimeType: 'audio/mp4',
        sizeBytes: 100,
      },
      `audio_${randomUUID()}`,
    );
    expect(badKey.status).toBe(400);
    const invalidMime = await post(
      'sessions',
      userId,
      {
        activityId,
        batchId: randomUUID(),
        category: 'AUDIO',
        originalName: 'voice.m4a',
        mimeType: 'audio/mpeg',
        sizeBytes: 100,
      },
      `audio_${randomUUID()}`,
    );
    expect(invalidMime.status).toBe(400);
    const oversize = await post(
      'sessions',
      userId,
      {
        activityId,
        batchId: randomUUID(),
        category: 'AUDIO',
        originalName: 'voice.m4a',
        mimeType: 'audio/mp4',
        sizeBytes: 10 * 1024 * 1024 + 1,
      },
      `audio_${randomUUID()}`,
    );
    expect(oversize.status).toBe(400);
    const bytes = makeTestVideo(600_001);
    const created = await post(
      'sessions',
      userId,
      {
        activityId,
        batchId: randomUUID(),
        category: 'AUDIO',
        originalName: 'voice.m4a',
        mimeType: 'audio/mp4',
        sizeBytes: bytes.length,
      },
      `audio_${randomUUID()}`,
    );
    expect(created.status).toBe(200);
    const id = ((await created.json()) as { data: { id: string } }).data.id;
    expect(
      (
        await fetch(`${baseUrl}/api/v1/uploads/local/${id}`, {
          method: 'PUT',
          headers: { 'x-test-user': userId, 'content-type': 'audio/mp4' },
          body: bytes,
        })
      ).status,
    ).toBe(200);
    expect((await post(`sessions/${id}/complete`, userId)).status).toBe(409);
    expect(await db.file.count({ where: { uploadSessionId: id } })).toBe(0);
  });

  it('accepts audio/webm with codecs parameter, probes duration, and rejects video-track webm', async () => {
    const bytes = makeTestWebmAudio(4_500);
    const created = await post(
      'sessions',
      userId,
      {
        activityId,
        batchId: randomUUID(),
        category: 'AUDIO',
        originalName: 'rec.webm',
        mimeType: 'audio/webm;codecs=opus',
        sizeBytes: bytes.length,
      },
      `audio_webm_${randomUUID()}`,
    );
    expect(created.status).toBe(200);
    const session = ((await created.json()) as { data: { id: string; objectKey: string } }).data;
    expect(session.objectKey).toMatch(/\.webm$/);
    expect((await db.uploadSession.findUniqueOrThrow({ where: { id: session.id } })).mimeType).toBe(
      'audio/webm',
    );
    expect(
      (
        await fetch(`${baseUrl}/api/v1/uploads/local/${session.id}`, {
          method: 'PUT',
          headers: { 'x-test-user': userId, 'content-type': 'audio/webm;codecs=opus' },
          body: bytes,
        })
      ).status,
    ).toBe(200);
    expect((await post(`sessions/${session.id}/complete`, userId)).status).toBe(200);
    const file = await db.file.findUniqueOrThrow({ where: { uploadSessionId: session.id } });
    expect(file.mimeType).toBe('audio/webm');
    expect(file.audioDurationMs).toBe(4_500);

    const videoBytes = makeTestWebmAudio(3_000, { withVideo: true });
    const videoSession = await post(
      'sessions',
      userId,
      {
        activityId,
        batchId: randomUUID(),
        category: 'AUDIO',
        originalName: 'clip.webm',
        mimeType: 'audio/webm',
        sizeBytes: videoBytes.length,
      },
      `audio_webm_video_${randomUUID()}`,
    );
    expect(videoSession.status).toBe(200);
    const videoId = ((await videoSession.json()) as { data: { id: string } }).data.id;
    expect(
      (
        await fetch(`${baseUrl}/api/v1/uploads/local/${videoId}`, {
          method: 'PUT',
          headers: { 'x-test-user': userId, 'content-type': 'audio/webm' },
          body: videoBytes,
        })
      ).status,
    ).toBe(200);
    expect((await post(`sessions/${videoId}/complete`, userId)).status).toBe(409);
    expect(await db.file.count({ where: { uploadSessionId: videoId } })).toBe(0);
  });
});
