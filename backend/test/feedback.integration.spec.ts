import 'dotenv/config';
import { randomBytes, randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import {
  FileStatus,
  PrismaClient,
  UploadCategory,
  UploadStatus,
} from '@prisma/client';
import type { EnvironmentVariables } from '../src/config/environment';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { FeedbackService } from '../src/modules/feedback/feedback.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';

describe('M7-BE-02 feedback tickets', () => {
  const db = new PrismaClient();
  const encryptionKey = randomBytes(32).toString('base64');
  const config = {
    get: (key: keyof EnvironmentVariables) =>
      key === 'PHONE_ENCRYPTION_KEY' ? encryptionKey : '',
  } as unknown as ConfigService<EnvironmentVariables, true>;
  const feedback = new FeedbackService(
    db as unknown as PrismaService,
    new AuditService(db as unknown as PrismaService),
    config,
  );
  const safetyCheck = jest.fn<Promise<void>, [string, 1 | 2 | 3 | 4, string]>();
  const checkedFeedback = new FeedbackService(
    db as unknown as PrismaService,
    new AuditService(db as unknown as PrismaService),
    config,
    { assertTextAllowed: safetyCheck } as unknown as ContentSafetyService,
  );
  const ownerId = randomUUID();
  const otherId = randomUUID();
  const createdTicketIds: string[] = [];

  async function createImageFile(userId: string) {
    const id = randomUUID();
    const objectKey = `uploads/${userId}/00000000-0000-0000-0000-000000000000/${id}.jpg`;
    await db.uploadSession.create({
      data: {
        id,
        ownerId: userId,
        batchId: randomUUID(),
        requestKey: `fb-${id}`,
        requestHash: 'a'.repeat(64),
        bucket: 'test',
        objectKey,
        originalName: 'shot.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: BigInt(128),
        category: UploadCategory.IMAGE,
        status: UploadStatus.UPLOADED,
        expiresAt: new Date(Date.now() + 600_000),
        uploadedAt: new Date(),
      },
    });
    return db.file.create({
      data: {
        id,
        uploadSessionId: id,
        ownerId: userId,
        bucket: 'test',
        objectKey,
        originalName: 'shot.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: BigInt(128),
        category: UploadCategory.IMAGE,
        status: FileStatus.UPLOADED,
        uploadedAt: new Date(),
      },
    });
  }

  beforeAll(async () => {
    await db.$connect();
    await db.user.createMany({
      data: [
        { id: ownerId, openid: `fb-owner-${ownerId}` },
        { id: otherId, openid: `fb-other-${otherId}` },
      ],
    });
  });

  afterAll(async () => {
    await db.feedbackAttachment.deleteMany({ where: { ticketId: { in: createdTicketIds } } });
    await db.feedbackMessage.deleteMany({ where: { ticketId: { in: createdTicketIds } } });
    await db.auditLog.deleteMany({
      where: { actorId: { in: [ownerId, otherId] }, targetType: 'FeedbackTicket' },
    });
    await db.feedbackTicket.deleteMany({ where: { id: { in: createdTicketIds } } });
    const files = await db.file.findMany({
      where: { ownerId: { in: [ownerId, otherId] } },
      select: { id: true, uploadSessionId: true },
    });
    await db.file.deleteMany({ where: { id: { in: files.map((f) => f.id) } } });
    await db.uploadSession.deleteMany({
      where: { id: { in: files.map((f) => f.uploadSessionId) } },
    });
    await db.user.deleteMany({ where: { id: { in: [ownerId, otherId] } } });
    await db.$disconnect();
  });

  it('creates BUG ticket as OPEN/P2, masks phone, hides internals, and 404s strangers', async () => {
    const key = `create-${randomUUID().slice(0, 12)}`;
    const created = await feedback.create(
      ownerId,
      {
        category: 'BUG',
        subject: '无法打卡',
        description: '提交后白屏',
        contactPhone: '+8613800138000',
        clientContext: {
          pagePath: '/pages/checkin/index',
          activityId: randomUUID(),
          token: 'should-drop',
          latitude: '31.2',
        },
      },
      key,
      'req-create',
    );
    createdTicketIds.push(created.id);
    expect(created.status).toBe('OPEN');
    expect(created.priority).toBe('P2');
    expect(created.category).toBe('BUG');
    expect(created.contactPhoneMasked?.endsWith('8000')).toBe(true);
    const ctx = created.clientContext as Record<string, string> | null;
    expect(ctx?.pagePath).toBe('/pages/checkin/index');
    expect(typeof ctx?.activityId).toBe('string');
    expect(ctx?.token).toBeUndefined();
    expect(ctx?.latitude).toBeUndefined();

    const again = await feedback.create(
      ownerId,
      {
        category: 'BUG',
        subject: '无法打卡',
        description: '提交后白屏',
        contactPhone: '+8613800138000',
        clientContext: {
          pagePath: '/pages/checkin/index',
          activityId: (created.clientContext as { activityId: string }).activityId,
        },
      },
      key,
      'req-create-retry',
    );
    expect(again.id).toBe(created.id);

    await expect(
      feedback.create(
        ownerId,
        {
          category: 'OTHER',
          subject: '别的',
          description: '建议',
        },
        key,
        'req-conflict',
      ),
    ).rejects.toMatchObject({ status: 409 });

    const detail = await feedback.detail(ownerId, created.id);
    expect(detail.messages).toHaveLength(1);
    expect(detail.messages[0].senderType).toBe('USER');
    await db.feedbackMessage.create({
      data: {
        ticketId: created.id,
        senderType: 'STAFF_INTERNAL',
        senderId: otherId,
        body: '内部备注不可见',
      },
    });
    expect((await feedback.detail(ownerId, created.id)).messages.every((m) => m.senderType !== 'STAFF_INTERNAL')).toBe(
      true,
    );
    await expect(feedback.detail(otherId, created.id)).rejects.toMatchObject({ status: 404 });
    expect((await feedback.list(ownerId, { page: 1, pageSize: 20 })).total).toBeGreaterThanOrEqual(1);
    expect((await feedback.list(otherId, { page: 1, pageSize: 20 })).total).toBe(0);
  });

  it('checks ticket text before writing and rejects when WeChat review is unavailable', async () => {
    const key = `safety-${randomUUID().slice(0, 12)}`;
    safetyCheck.mockRejectedValueOnce(new Error('safety unavailable'));
    await expect(
      checkedFeedback.create(
        ownerId,
        { category: 'BUG', subject: '测试标题', description: '测试描述' },
        key,
        'req-safety',
      ),
    ).rejects.toThrow('safety unavailable');
    expect(safetyCheck).toHaveBeenCalledWith(ownerId, 2, '测试标题');
    expect(await db.feedbackTicket.count({ where: { userId: ownerId, requestKey: key } })).toBe(0);
  });

  it('binds FEEDBACK_ATTACHMENT images and rejects already BOUND files', async () => {
    const image = await createImageFile(ownerId);
    const key = `attach-${randomUUID().slice(0, 12)}`;
    const ticket = await feedback.create(
      ownerId,
      {
        category: 'CHECKIN_UPLOAD',
        subject: '上传失败',
        description: '截图说明',
        attachmentFileIds: [image.id],
      },
      key,
      'req-attach',
    );
    createdTicketIds.push(ticket.id);
    const bound = await db.file.findUniqueOrThrow({ where: { id: image.id } });
    expect(bound.status).toBe(FileStatus.BOUND);
    const attachment = await db.feedbackAttachment.findUniqueOrThrow({ where: { fileId: image.id } });
    expect(attachment.purpose).toBe('FEEDBACK_ATTACHMENT');
    expect((await feedback.detail(ownerId, ticket.id)).attachments).toEqual([
      expect.objectContaining({ fileId: image.id, purpose: 'FEEDBACK_ATTACHMENT' }),
    ]);

    const second = await createImageFile(ownerId);
    await db.file.update({ where: { id: second.id }, data: { status: FileStatus.BOUND } });
    await expect(
      feedback.create(
        ownerId,
        {
          category: 'BUG',
          subject: '再绑一次',
          description: '应失败',
          attachmentFileIds: [second.id],
        },
        `attach2-${randomUUID().slice(0, 10)}`,
        'req-attach-fail',
      ),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('covers user cancel, WAITING_USER supplement, and reopen transitions', async () => {
    const cancelTicket = await feedback.create(
      ownerId,
      { category: 'ACCOUNT', subject: '取消用例', description: '马上取消' },
      `cancel-${randomUUID().slice(0, 10)}`,
      'req-cancel-create',
    );
    createdTicketIds.push(cancelTicket.id);
    const cancelled = await feedback.cancel(ownerId, cancelTicket.id, 'req-cancel');
    expect(cancelled).toMatchObject({ status: 'CLOSED', resolution: 'USER_CANCELLED' });
    expect((await feedback.cancel(ownerId, cancelTicket.id, 'req-cancel-idem')).status).toBe('CLOSED');
    await expect(
      feedback.reopen(ownerId, cancelTicket.id, { reason: '还想重开' }, 'req-reopen-cancel'),
    ).rejects.toMatchObject({ status: 409 });

    const waitingTicket = await feedback.create(
      ownerId,
      { category: 'OTHER', subject: '建议标题', description: '希望增加导出' },
      `wait-${randomUUID().slice(0, 10)}`,
      'req-wait-create',
    );
    createdTicketIds.push(waitingTicket.id);
    expect(waitingTicket.priority).toBe('P3');
    await db.feedbackTicket.update({
      where: { id: waitingTicket.id },
      data: { status: 'WAITING_USER' },
    });
    const message = await feedback.addMessage(
      ownerId,
      waitingTicket.id,
      { body: '补充：导出月报' },
      'req-wait-msg',
    );
    expect(message.status).toBe('IN_PROGRESS');

    await db.feedbackTicket.update({
      where: { id: waitingTicket.id },
      data: {
        status: 'RESOLVED',
        resolvedAt: new Date(),
        firstResolvedAt: new Date(),
      },
    });
    const reopened = await feedback.reopen(
      ownerId,
      waitingTicket.id,
      { reason: '问题仍在' },
      'req-reopen',
    );
    expect(reopened.status).toBe('OPEN');
    expect(reopened.reopenReason).toBe('问题仍在');
    expect(reopened.firstResolvedAt).toBeTruthy();
    expect(reopened.resolvedAt).toBeNull();
  });
});
