import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import type { EnvironmentVariables } from '../src/config/environment';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { FileReviewMonitor } from '../src/modules/file/file-review-monitor';
import { StorageGateway } from '../src/modules/file/storage.gateway';
import { WechatMediaReviewService } from '../src/modules/file/wechat-media-review.service';
import { InboxService } from '../src/modules/notification/inbox.service';

// Monitor scans all pending files; run this only against an isolated migrated database.
const isolated = process.env.EASYHE_PRELAUNCH_ISOLATED === '1';
(isolated ? describe : describe.skip)('WeChat media owner notifications', () => {
  const db = new PrismaClient();
  const prisma = db as unknown as PrismaService;
  const ownerId = randomUUID();
  const rejectedFileId = randomUUID();
  const delayedFileId = randomUUID();
  const sessionIds = [randomUUID(), randomUUID()];
  const traceIds = [randomUUID(), randomUUID()];
  const files = [rejectedFileId, delayedFileId];
  const review = new WechatMediaReviewService(
    prisma,
    {} as StorageGateway,
    {} as ContentSafetyService,
    new AuditService(prisma),
  );
  const inbox = new InboxService(prisma);

  beforeAll(async () => {
    if (!/^\/easyhe_prelaunch_[a-f0-9]{12}$/.test(new URL(process.env.DATABASE_URL!).pathname))
      throw new Error('Requires isolated migrated database');
    await db.$connect();
    await db.user.create({ data: { id: ownerId, openid: `media-inbox-${ownerId}` } });
    for (let i = 0; i < files.length; i++) {
      const objectKey = `sealed/media-inbox-${files[i]}`;
      await db.uploadSession.create({
        data: {
          id: sessionIds[i],
          ownerId,
          batchId: randomUUID(),
          requestKey: `media-${i}`,
          requestHash: 'a'.repeat(64),
          bucket: 'test',
          objectKey,
          originalName: 'test.png',
          mimeType: 'image/png',
          sizeBytes: 100n,
          category: 'IMAGE',
          status: 'UPLOADED',
          expiresAt: new Date(Date.now() + 3600_000),
          uploadedAt: new Date(Date.now() - 31 * 60_000),
        },
      });
      await db.file.create({
        data: {
          id: files[i],
          uploadSessionId: sessionIds[i],
          ownerId,
          bucket: 'test',
          objectKey,
          originalName: 'test.png',
          mimeType: 'image/png',
          sizeBytes: 100n,
          category: 'IMAGE',
          auditStatus: 'PENDING',
          status: 'UPLOADED',
          uploadedAt: new Date(Date.now() - 31 * 60_000),
        },
      });
      await db.wechatMediaReview.create({
        data: {
          fileId: files[i],
          traceId: traceIds[i],
          state: 'ACCEPTED',
          objectKey,
          acceptedAt: new Date(Date.now() - 31 * 60_000),
        },
      });
    }
  });

  afterAll(async () => {
    await db.inboxMessage.deleteMany({ where: { userId: ownerId } });
    await db.auditLog.deleteMany({ where: { actorId: ownerId } });
    await db.wechatMediaReview.deleteMany({ where: { fileId: { in: files } } });
    await db.file.deleteMany({ where: { id: { in: files } } });
    await db.uploadSession.deleteMany({ where: { id: { in: sessionIds } } });
    await db.user.delete({ where: { id: ownerId } });
    await db.$disconnect();
  });

  it('notifies rejection once and exposes only the owner file metadata', async () => {
    await review.applyResult(traceIds[0], 'risky', 'wx-test', 'wx-test');
    await review.applyResult(traceIds[0], 'risky', 'wx-test', 'wx-test');
    const messages = (await inbox.list(ownerId, 1, 20)).items;
    expect(messages.filter((row) => row.kind === 'FILE_REVIEW_REJECTED')).toHaveLength(1);
    expect(messages.find((row) => row.kind === 'FILE_REVIEW_REJECTED')).toMatchObject({
      targetId: rejectedFileId,
      fileCategory: 'IMAGE',
      fileAuditStatus: 'REJECTED',
    });
    expect((await db.file.findUniqueOrThrow({ where: { id: rejectedFileId } })).auditStatus).toBe(
      'REJECTED',
    );
  });

  it('sends a delayed notice and resolves it when a late pass arrives', async () => {
    const monitor = new FileReviewMonitor(
      prisma,
      { submit: jest.fn() } as unknown as WechatMediaReviewService,
      { get: () => 'live' } as unknown as ConfigService<EnvironmentVariables, true>,
    );
    await monitor.tick();
    expect(
      (await inbox.list(ownerId, 1, 20)).items.some(
        (row) => row.kind === 'FILE_REVIEW_DELAYED' && row.targetId === delayedFileId,
      ),
    ).toBe(true);
    await review.applyResult(traceIds[1], 'pass', 'wx-test', 'wx-test');
    const messages = (await inbox.list(ownerId, 1, 20)).items;
    expect(
      messages.some((row) => row.kind === 'FILE_REVIEW_PASSED' && row.targetId === delayedFileId),
    ).toBe(true);
    expect(messages.filter((row) => row.kind === 'FILE_REVIEW_DELAYED')).toHaveLength(1);
    expect((await db.file.findUniqueOrThrow({ where: { id: delayedFileId } })).auditStatus).toBe(
      'PASSED',
    );
  });
});
