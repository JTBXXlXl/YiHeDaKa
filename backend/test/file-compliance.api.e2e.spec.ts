import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Response } from 'express';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import {
  ActivityStatus,
  ActivityType,
  FileStatus,
  PrismaClient,
  UploadCategory,
  UploadStatus,
} from '@prisma/client';
import { ApiExceptionFilter } from '../src/common/http/api-exception.filter';
import { ApiResponseInterceptor } from '../src/common/http/api-response.interceptor';
import { API_GLOBAL_PREFIX } from '../src/common/http/api-paths';
import { RequestIdMiddleware, type RequestWithId } from '../src/common/http/request-id.middleware';
import { createValidationPipe } from '../src/common/http/validation.pipe';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { AccessGuard } from '../src/modules/auth/access.guard';
import { FileCleanupService } from '../src/modules/file/file-cleanup.service';
import { FileReviewService } from '../src/modules/file/file-review.service';
import { FileService } from '../src/modules/file/file.service';
import { UploadPolicy } from '../src/modules/file/upload.policy';
import { StaffFileComplianceController } from '../src/modules/file/staff-file-compliance.controller';
import { StorageGateway } from '../src/modules/file/storage.gateway';
import { PlatformRoleService } from '../src/modules/platform/platform-role.service';

const db = new PrismaClient();
@Module({
  controllers: [StaffFileComplianceController],
  providers: [
    PlatformRoleService,
    FileCleanupService,
    FileReviewService,
    AuditService,
    OutboxService,
    StorageGateway,
    { provide: PrismaService, useValue: db },
    {
      provide: ConfigService,
      useValue: {
        get: (key: string) =>
          key === 'COS_MODE'
            ? 'local'
            : key === 'LOCAL_STORAGE_ROOT'
              ? 'storage/test-compliance-api'
              : '',
      },
    },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: ApiResponseInterceptor },
  ],
})
class FileComplianceTestModule {}

describe('M3-BE-03 staff compliance API', () => {
  const userId = randomUUID();
  const moderatorId = randomUUID();
  const activityId = randomUUID();
  const sessionId = randomUUID();
  const fileId = randomUUID();
  let baseUrl: string;
  let close: () => Promise<void>;

  beforeAll(async () => {
    await db.$connect();
    await db.user.create({ data: { id: userId, openid: `compliance_${userId}` } });
    await db.user.create({ data: { id: moderatorId, openid: `compliance_mod_${moderatorId}` } });
    await db.platformUserRole.create({
      data: { userId: moderatorId, role: 'PLATFORM_MODERATOR' },
    });
    await db.activity.create({
      data: {
        id: activityId,
        ownerId: userId,
        type: ActivityType.CHECKIN,
        title: '合规测试',
        startAt: new Date(),
        status: ActivityStatus.PUBLISHED,
      },
    });
    await db.uploadSession.create({
      data: {
        id: sessionId,
        ownerId: userId,
        activityId,
        batchId: randomUUID(),
        requestKey: `compliance_${sessionId}`,
        requestHash: 'b'.repeat(64),
        bucket: 'local-private',
        objectKey: `uploads/${userId}/${activityId}/${sessionId}.pdf`,
        originalName: 'test.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 8n,
        category: UploadCategory.DOCUMENT,
        status: UploadStatus.UPLOADED,
        expiresAt: new Date(Date.now() + 600_000),
        uploadedAt: new Date(),
      },
    });
    await db.file.create({
      data: {
        id: fileId,
        uploadSessionId: sessionId,
        ownerId: userId,
        activityId,
        bucket: 'local-private',
        objectKey: `uploads/${userId}/${activityId}/${sessionId}.pdf`,
        originalName: 'test.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 8n,
        category: UploadCategory.DOCUMENT,
        status: FileStatus.BOUND,
        uploadedAt: new Date(),
      },
    });
    const module = await Test.createTestingModule({
      imports: [FileComplianceTestModule],
    })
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
    const job = await db.fileDeletionJob.findUnique({ where: { uploadSessionId: sessionId } });
    if (job) await db.fileDeletionJob.delete({ where: { id: job.id } });
    await db.auditLog.deleteMany({ where: { targetId: fileId } });
    if (job) await db.outboxEvent.deleteMany({ where: { aggregateId: job.id } });
    await db.file.delete({ where: { id: fileId } });
    await db.uploadSession.delete({ where: { id: sessionId } });
    await db.activity.delete({ where: { id: activityId } });
    await db.platformUserRole.deleteMany({ where: { userId: moderatorId } });
    await db.user.deleteMany({ where: { id: { in: [userId, moderatorId] } } });
    await db.$disconnect();
  });

  const post = (id: string, reason: string, actor?: string) =>
    fetch(`${baseUrl}/api/v1/staff/files/${id}/compliance-delete`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(actor ? { 'x-test-user': actor } : {}),
      },
      body: JSON.stringify({ reason }),
    });

  it('requires staff auth, validates reason and hides missing files', async () => {
    expect((await post(fileId, '合规测试原因')).status).toBe(403);
    expect((await post(fileId, '短', moderatorId)).status).toBe(400);
    expect((await post(randomUUID(), '合规测试原因', moderatorId)).status).toBe(404);
    const created = await post(fileId, '合规测试原因', moderatorId);
    expect(created.status).toBe(200);
    const data = (await created.json()) as { data: { id: string; status: string } };
    expect(data.data.status).toBe('PENDING');
    expect((await post(fileId, '合规测试原因', moderatorId)).status).toBe(200);
  });

  it('denies owner metadata after the file enters deletion', async () => {
    await db.file.update({
      where: { id: fileId },
      data: { activityId: null, status: FileStatus.BOUND },
    });
    const files = new FileService(
      db as unknown as PrismaService,
      {} as StorageGateway,
      {} as UploadPolicy,
      {} as AuditService,
    );
    await expect(files.metadata(fileId, userId)).resolves.toMatchObject({ id: fileId });
    await db.file.update({
      where: { id: fileId },
      data: { status: FileStatus.DELETED, deletedAt: new Date() },
    });
    await expect(files.metadata(fileId, userId)).rejects.toMatchObject({ status: 404 });
  });
});
