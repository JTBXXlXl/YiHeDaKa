import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { ConfigService } from '@nestjs/config';
import {
  ActivityStatus,
  ActivityType,
  FileStatus,
  PrismaClient,
  UploadCategory,
  UploadStatus,
} from '@prisma/client';
import type { EnvironmentVariables } from '../src/config/environment';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { FileCleanupService } from '../src/modules/file/file-cleanup.service';
import { StorageGateway } from '../src/modules/file/storage.gateway';

const db = new PrismaClient();
const root = `storage/test-cleanup-${randomUUID()}`;
const config = {
  get: (key: string) => (key === 'COS_MODE' ? 'local' : key === 'LOCAL_STORAGE_ROOT' ? root : ''),
} as ConfigService<EnvironmentVariables, true>;
const storage = new StorageGateway(config);
const cleanup = new FileCleanupService(
  db as PrismaService,
  storage,
  new AuditService(db as PrismaService),
  new OutboxService(db as PrismaService),
);

describe('M3-BE-03 file cleanup', () => {
  const userId = randomUUID();
  const activityId = randomUUID();
  const sessions: string[] = [];

  beforeAll(async () => {
    await db.$connect();
    await db.user.create({ data: { id: userId, openid: `cleanup_${userId}` } });
    await db.activity.create({
      data: {
        id: activityId,
        ownerId: userId,
        type: ActivityType.CHECKIN,
        title: '清理测试',
        startAt: new Date(),
        status: ActivityStatus.PUBLISHED,
      },
    });
  });

  afterAll(async () => {
    const jobs = await db.fileDeletionJob.findMany({
      where: { uploadSessionId: { in: sessions } },
      select: { id: true },
    });
    const files = await db.file.findMany({
      where: { uploadSessionId: { in: sessions } },
      select: { id: true },
    });
    await db.fileDeletionJob.deleteMany({ where: { id: { in: jobs.map((j) => j.id) } } });
    await db.file.deleteMany({ where: { uploadSessionId: { in: sessions } } });
    const events = await db.outboxEvent.findMany({
      where: { aggregateId: { in: [...sessions, ...jobs.map((j) => j.id)] } },
      select: { id: true },
    });
    await db.processedEvent.deleteMany({ where: { eventId: { in: events.map((e) => e.id) } } });
    await db.outboxEvent.deleteMany({ where: { id: { in: events.map((e) => e.id) } } });
    await db.auditLog.deleteMany({
      where: {
        targetId: { in: [...sessions, ...jobs.map((j) => j.id), ...files.map((f) => f.id)] },
      },
    });
    await db.uploadSession.deleteMany({ where: { id: { in: sessions } } });
    await db.activity.delete({ where: { id: activityId } });
    await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
    const target = resolve(process.cwd(), root);
    if (relative(resolve(process.cwd(), 'storage'), target).startsWith('test-cleanup-'))
      await rm(target, { recursive: true, force: true });
  });

  async function createSession(
    status: UploadStatus,
    fileStatus?: FileStatus,
    category: UploadCategory = UploadCategory.DOCUMENT,
  ) {
    const id = randomUUID();
    sessions.push(id);
    const objectKey = `uploads/${userId}/${activityId}/${id}.${category === UploadCategory.AUDIO ? 'm4a' : 'pdf'}`;
    const bytes = Buffer.from('%PDF-1.7');
    const mimeType = category === UploadCategory.AUDIO ? 'audio/mp4' : 'application/pdf';
    await storage.putLocal(objectKey, {
      bytes,
      sizeBytes: bytes.length,
      mimeType,
    });
    const uploadedAt = new Date(Date.now() - 25 * 60 * 60_000);
    await db.uploadSession.create({
      data: {
        id,
        ownerId: userId,
        activityId,
        batchId: randomUUID(),
        requestKey: `cleanup_${id}`,
        requestHash: 'a'.repeat(64),
        bucket: 'local-private',
        objectKey,
        originalName: category === UploadCategory.AUDIO ? 'test.m4a' : 'test.pdf',
        mimeType,
        sizeBytes: BigInt(bytes.length),
        category,
        status,
        expiresAt: new Date(Date.now() - 60_000),
        uploadedAt: status === UploadStatus.PENDING ? null : uploadedAt,
      },
    });
    let fileId: string | undefined;
    if (fileStatus) {
      fileId = randomUUID();
      await db.file.create({
        data: {
          id: fileId,
          uploadSessionId: id,
          ownerId: userId,
          activityId,
          bucket: 'local-private',
          objectKey,
          originalName: category === UploadCategory.AUDIO ? 'test.m4a' : 'test.pdf',
          mimeType,
          sizeBytes: BigInt(bytes.length),
          category,
          status: fileStatus,
          uploadedAt,
        },
      });
    }
    return { id, fileId, objectKey };
  }

  it('removes a lease-scoped object after an interrupted stream expires', async () => {
    const session = await createSession(UploadStatus.PENDING);
    await db.uploadSession.update({
      where: { id: session.id },
      data: { expiresAt: new Date(Date.now() + 60_000) },
    });
    const leaseId = randomUUID();
    const tempObjectKey = session.objectKey.replace(
      /\/[0-9a-f-]{36}(\.[a-z0-9]+)$/,
      `/${leaseId}$1`,
    );
    const bytes = Buffer.from('%PDF-1.7');
    await storage.putLocal(tempObjectKey, {
      bytes,
      sizeBytes: bytes.length,
      mimeType: 'application/pdf',
    });
    await db.uploadStreamLease.create({
      data: {
        id: leaseId,
        sessionId: session.id,
        ownerId: userId,
        tempObjectKey,
        status: 'ACTIVE',
        expiresAt: new Date(Date.now() - 120_000),
      },
    });
    expect(await cleanup.cleanupExpiredUploadLeases()).toBe(1);
    expect(await storage.head(tempObjectKey)).toBeNull();
    expect(await db.uploadStreamLease.count({ where: { id: leaseId } })).toBe(0);
  });

  it('deletes expired pending and 24-hour unbound objects but preserves BOUND', async () => {
    const pending = await createSession(UploadStatus.PENDING);
    const unbound = await createSession(UploadStatus.UPLOADED, FileStatus.UPLOADED);
    const bound = await createSession(UploadStatus.UPLOADED, FileStatus.BOUND);
    const boundAudio = await createSession(
      UploadStatus.UPLOADED,
      FileStatus.BOUND,
      UploadCategory.AUDIO,
    );
    expect(await cleanup.enqueueExpired()).toBe(2);
    expect(await db.file.findUniqueOrThrow({ where: { id: unbound.fileId } })).toMatchObject({
      status: FileStatus.DELETING,
    });
    expect(await cleanup.processDue()).toBe(2);
    expect(await storage.head(pending.objectKey)).toBeNull();
    expect(await storage.head(unbound.objectKey)).toBeNull();
    expect(await storage.head(bound.objectKey)).not.toBeNull();
    expect(await storage.head(boundAudio.objectKey)).not.toBeNull();
    expect(await db.file.findUniqueOrThrow({ where: { id: unbound.fileId } })).toMatchObject({
      status: FileStatus.DELETED,
    });
    expect(await db.file.findUniqueOrThrow({ where: { id: bound.fileId } })).toMatchObject({
      status: FileStatus.BOUND,
    });
    expect(await db.file.findUniqueOrThrow({ where: { id: boundAudio.fileId } })).toMatchObject({
      status: FileStatus.BOUND,
    });
    expect(await cleanup.enqueueExpired()).toBe(0);
  });

  it('retries failures, dead-letters after five attempts, and permits replay', async () => {
    const failed = await createSession(UploadStatus.PENDING);
    expect(await cleanup.enqueueExpired()).toBe(1);
    const reject = jest
      .spyOn(storage, 'delete')
      .mockRejectedValue(new Error('storage unavailable'));
    for (let attempt = 1; attempt <= 5; attempt++) {
      expect(await cleanup.processDue()).toBe(0);
      const job = await db.fileDeletionJob.findUniqueOrThrow({
        where: { uploadSessionId: failed.id },
      });
      expect(job.attempts).toBe(attempt);
      if (attempt < 5)
        await db.fileDeletionJob.update({
          where: { id: job.id },
          data: { nextAttemptAt: new Date(0) },
        });
    }
    const dead = await db.fileDeletionJob.findUniqueOrThrow({
      where: { uploadSessionId: failed.id },
    });
    expect(dead.status).toBe('DEAD_LETTER');
    expect(await cleanup.replay(dead.id)).toBe(true);
    reject.mockRestore();
    expect(await cleanup.processDue()).toBe(1);
    expect(await storage.head(failed.objectKey)).toBeNull();
  });

  it('allows explicit compliance deletion of BOUND while retaining metadata', async () => {
    const bound = await createSession(UploadStatus.UPLOADED, FileStatus.BOUND);
    const result = await cleanup.requestCompliance(
      bound.fileId!,
      { adminId: randomUUID() },
      '合规测试处置',
      `req_${randomUUID()}`,
    );
    expect(result.status).toBe('PENDING');
    expect(await cleanup.processDue()).toBe(1);
    expect(await storage.head(bound.objectKey)).toBeNull();
    expect(await db.file.findUniqueOrThrow({ where: { id: bound.fileId } })).toMatchObject({
      status: FileStatus.DELETED,
    });
  });

  it('recovers an interrupted RUNNING lease without duplicate deletion', async () => {
    const pending = await createSession(UploadStatus.PENDING);
    expect(await cleanup.enqueueExpired()).toBe(1);
    await db.fileDeletionJob.update({
      where: { uploadSessionId: pending.id },
      data: {
        status: 'RUNNING',
        attempts: 1,
        leaseUntil: new Date(Date.now() - 1_000),
      },
    });
    const results = await Promise.all([cleanup.processDue(), cleanup.processDue()]);
    expect(results.reduce((sum, value) => sum + value, 0)).toBe(1);
    expect(
      (await db.fileDeletionJob.findUniqueOrThrow({ where: { uploadSessionId: pending.id } }))
        .status,
    ).toBe('COMPLETED');
  });
});
