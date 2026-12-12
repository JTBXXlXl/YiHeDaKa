import 'dotenv/config';
import { allowContentSafety } from './content-safety.stub';
import { randomUUID } from 'node:crypto';
import {
  ActivityStatus,
  ActivityType,
  BookReviewStatus,
  BookVisibility,
  FileAuditStatus,
  FileStatus,
  GroupRole,
  PrismaClient,
  UploadCategory,
  UploadStatus,
} from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { BookService } from '../src/modules/book/book.service';
import { CheckinService } from '../src/modules/checkin/checkin.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { FileService } from '../src/modules/file/file.service';
import { StorageGateway } from '../src/modules/file/storage.gateway';

jest.setTimeout(30_000);

describe('M9-BE-01 books against PostgreSQL', () => {
  const db = new PrismaClient();
  const books = new BookService(
    db as unknown as PrismaService,
    new AuditService(db as unknown as PrismaService),
  );
  const checkins = new CheckinService(
    db as unknown as PrismaService,
    { assertBindable: jest.fn() } as unknown as FileService,
    new AuditService(db as unknown as PrismaService),
    new OutboxService(db as unknown as PrismaService),
    allowContentSafety,
  );
  const createCheckin = (...args: Parameters<CheckinService['create']>) =>
    checkins.create(
      { ...args[0], title: args[0].title ?? '测试打卡' },
      args[1],
      args[2],
      args[3],
      args[4],
    );
  const owner = randomUUID(),
    member = randomUUID(),
    outsider = randomUUID();
  const groupId = randomUUID(),
    activityId = randomUUID();

  beforeAll(async () => {
    await db.$connect();
    for (const id of [owner, member, outsider])
      await db.user.create({ data: { id, openid: `book-${id}` } });
    await db.group.create({ data: { id: groupId, ownerId: owner, name: '读书圈' } });
    await db.groupMember.createMany({
      data: [
        { groupId, userId: owner, role: GroupRole.OWNER },
        { groupId, userId: member, role: GroupRole.MEMBER },
      ],
    });
    await db.activity.create({
      data: {
        id: activityId,
        ownerId: owner,
        groupId,
        type: ActivityType.CHECKIN,
        title: '读书',
        startAt: new Date(),
        status: ActivityStatus.PUBLISHED,
      },
    });
  });

  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { actorId: { in: [owner, member, outsider] } } });
    await db.activityBookBinding.deleteMany({ where: { activityId } });
    await db.groupBook.deleteMany({ where: { groupId } });
    await db.book.deleteMany({ where: { createdByUserId: { in: [owner, member, outsider] } } });
    await db.activity.deleteMany({ where: { id: activityId } });
    await db.groupMember.deleteMany({ where: { groupId } });
    await db.group.deleteMany({ where: { id: groupId } });
    await db.user.deleteMany({ where: { id: { in: [owner, member, outsider] } } });
    await db.$disconnect();
  });

  it('creates an invisible personal reading context and submits directly from a book', async () => {
    const book = await books.create(owner, { title: '个人阅读测试' }, `book-${randomUUID()}`);
    const context = await books.personalReadingContext(owner, book.id);
    try {
      expect((await books.personalReadingContext(owner, book.id)).activityId).toBe(
        context.activityId,
      );
      const activity = await db.activity.findUniqueOrThrow({ where: { id: context.activityId } });
      expect(activity.creationKey).toBe('personal-reading-v1');
      expect(activity.groupId).toBeNull();
      await expect(
        createCheckin(
          { activityId: context.activityId, text: '无书记录' },
          owner,
          `personal-${randomUUID()}`,
          'personal-test',
        ),
      ).rejects.toMatchObject({ status: 400 });
      const result = await createCheckin(
        { activityId: context.activityId, bookId: book.id, text: '今日读书感想' },
        owner,
        `personal-${randomUUID()}`,
        'personal-test',
      );
      const submission = await db.checkinSubmission.findUniqueOrThrow({
        where: { id: result.id },
        include: { versions: true },
      });
      expect(submission.versions[0]?.bookId).toBe(book.id);
      expect(submission.activityId).toBe(context.activityId);
    } finally {
      const submissions = await db.checkinSubmission.findMany({
        where: { activityId: context.activityId },
        select: { id: true, versions: { select: { id: true } } },
      });
      const submissionIds = submissions.map((item) => item.id);
      const versionIds = submissions.flatMap((item) => item.versions.map((version) => version.id));
      await db.submissionFile.deleteMany({ where: { submissionVersionId: { in: versionIds } } });
      await db.checkinSubmissionVersion.deleteMany({ where: { id: { in: versionIds } } });
      await db.checkinSubmission.deleteMany({ where: { id: { in: submissionIds } } });
      await db.userActivityDailyStat.deleteMany({ where: { activityId: context.activityId } });
      await db.userActivityMonthlyStat.deleteMany({ where: { activityId: context.activityId } });
      await db.userActivityYearlyStat.deleteMany({ where: { activityId: context.activityId } });
      const events = await db.outboxEvent.findMany({
        where: { aggregateId: { in: submissionIds } },
        select: { id: true },
      });
      await db.processedEvent.deleteMany({
        where: { eventId: { in: events.map((item) => item.id) } },
      });
      await db.outboxEvent.deleteMany({ where: { id: { in: events.map((item) => item.id) } } });
      await db.activityMember.deleteMany({ where: { activityId: context.activityId } });
      await db.activityRule.deleteMany({ where: { activityId: context.activityId } });
      await db.activity.delete({ where: { id: context.activityId } });
    }
  });

  it('normalizes input and keeps creation idempotent under parallel retries', async () => {
    const key = `book-create-${randomUUID()}`;
    const rows = await Promise.all(
      Array.from({ length: 4 }, () =>
        books.create(owner, { title: '  阅读  ', isbn: '123-456-7890' }, key),
      ),
    );
    expect(new Set(rows.map((row) => row.id)).size).toBe(1);
    expect(rows[0].title).toBe('阅读');
    expect(rows[0].isbn).toBe('1234567890');
    await expect(books.create(owner, { title: '另一书' }, key)).rejects.toMatchObject({
      status: 409,
    });
    await expect(
      books.create(owner, { title: '   ' }, `book-${randomUUID()}`),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('enforces shelf and activity object permissions and binding idempotency', async () => {
    const book = await books.create(member, { title: '成员书' }, `book-${randomUUID()}`);
    await expect(
      books.groupBooks(outsider, groupId, { page: 1, pageSize: 20 }),
    ).rejects.toMatchObject({ status: 404 });
    await books.addToGroup(member, groupId, book.id);
    await books.addToGroup(member, groupId, book.id);
    expect(await db.groupBook.count({ where: { groupId, bookId: book.id } })).toBe(1);
    await expect(books.bind(member, activityId, book.id)).rejects.toMatchObject({ status: 403 });
    await books.bind(owner, activityId, book.id);
    await books.bind(owner, activityId, book.id);
    expect(await db.activityBookBinding.count({ where: { activityId, bookId: book.id } })).toBe(1);
    await expect(books.removeFromGroup(outsider, groupId, book.id)).rejects.toMatchObject({
      status: 404,
    });
    const ownerBook = await books.create(owner, { title: '圈主书' }, `book-${randomUUID()}`);
    await books.addToGroup(owner, groupId, ownerBook.id);
    await expect(books.removeFromGroup(member, groupId, ownerBook.id)).rejects.toMatchObject({
      status: 403,
    });
    await books.archive(member, book.id);
    await books.unbind(owner, activityId, book.id);
    await expect(books.bind(owner, activityId, book.id)).rejects.toMatchObject({ status: 404 });
    const ids = Array.from({ length: 50 }, () => randomUUID());
    await db.book.createMany({
      data: ids.map((id) => ({ id, title: `书-${id}`, createdByUserId: owner })),
    });
    await db.activityBookBinding.createMany({
      data: ids.map((bookId) => ({ activityId, bookId, boundByUserId: owner })),
    });
    await expect(books.bind(owner, activityId, ownerBook.id)).rejects.toMatchObject({
      status: 400,
    });
    await db.activity.update({ where: { id: activityId }, data: { status: ActivityStatus.ENDED } });
    await expect(books.bind(owner, activityId, ownerBook.id)).rejects.toMatchObject({
      status: 409,
    });
  });

  it('checks reading permission again after a member leaves the shelf', async () => {
    const book = await books.create(
      owner,
      { title: '只读正文', contentText: '第一章' },
      `book-${randomUUID()}`,
    );
    await expect(books.read(outsider, book.id)).rejects.toMatchObject({ status: 404 });
    expect((await books.read(owner, book.id)).contentText).toBe('第一章');
    await books.addToGroup(owner, groupId, book.id);
    expect((await books.read(member, book.id)).contentText).toBe('第一章');
    await db.groupMember.update({
      where: { groupId_userId: { groupId, userId: member } },
      data: { status: 'LEFT' },
    });
    await expect(books.read(member, book.id)).rejects.toMatchObject({ status: 404 });
    await db.groupMember.update({
      where: { groupId_userId: { groupId, userId: member } },
      data: { status: 'ACTIVE' },
    });
  });

  it('hides unreviewed and forged books, and revokes public reading after withdrawal', async () => {
    const book = await books.create(
      owner,
      { title: '待审核正文', contentText: '私密内容' },
      `book-${randomUUID()}`,
    );
    await expect(books.read(member, randomUUID())).rejects.toMatchObject({ status: 404 });
    await expect(books.contentAccess(member, randomUUID())).rejects.toMatchObject({ status: 404 });
    await db.book.update({
      where: { id: book.id },
      data: { reviewStatus: BookReviewStatus.PENDING },
    });
    await expect(books.read(outsider, book.id)).rejects.toMatchObject({ status: 404 });
    await expect(books.contentAccess(outsider, book.id)).rejects.toMatchObject({ status: 404 });
    await db.book.update({
      where: { id: book.id },
      data: { visibility: BookVisibility.PUBLIC, reviewStatus: BookReviewStatus.APPROVED },
    });
    expect((await books.read(outsider, book.id)).contentText).toBe('私密内容');
    await db.book.update({
      where: { id: book.id },
      data: { visibility: BookVisibility.PRIVATE, reviewStatus: BookReviewStatus.WITHDRAWN },
    });
    await expect(books.read(outsider, book.id)).rejects.toMatchObject({ status: 404 });
  });

  it('issues a 60-second file address only while shelf membership is active', async () => {
    const key = `books/read-${randomUUID()}.txt`;
    const session = await db.uploadSession.create({
      data: {
        ownerId: owner,
        batchId: randomUUID(),
        requestKey: randomUUID(),
        requestHash: '0'.repeat(64),
        bucket: 'test',
        objectKey: key,
        originalName: 'chapter.txt',
        mimeType: 'text/plain',
        sizeBytes: BigInt(7),
        category: UploadCategory.DOCUMENT,
        status: UploadStatus.UPLOADED,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    const file = await db.file.create({
      data: {
        uploadSessionId: session.id,
        ownerId: owner,
        bucket: 'test',
        objectKey: key,
        originalName: 'chapter.txt',
        mimeType: 'text/plain',
        sizeBytes: BigInt(7),
        category: UploadCategory.DOCUMENT,
        status: FileStatus.BOUND,
        auditStatus: FileAuditStatus.PASSED,
        uploadedAt: new Date(),
      },
    });
    const accessUrl = jest
      .fn()
      .mockImplementation(() => ({ url: '/signed', expiresAt: new Date(Date.now() + 60_000) }));
    const storage = {
      head: jest.fn().mockResolvedValue({ sizeBytes: 7, mimeType: 'text/plain' }),
      accessUrl,
    } as unknown as StorageGateway;
    const reader = new BookService(
      db as unknown as PrismaService,
      new AuditService(db as unknown as PrismaService),
      storage,
    );
    try {
      const book = await books.create(
        owner,
        { title: '文件正文', contentFileId: file.id },
        `book-${randomUUID()}`,
      );
      await books.addToGroup(owner, groupId, book.id);
      const opened = await reader.read(member, book.id);
      expect(opened.contentFile).toEqual({ mimeType: 'text/plain', originalName: 'chapter.txt' });
      const issued = await reader.contentAccess(member, book.id);
      expect(issued.url).toBe('/signed');
      expect(accessUrl).toHaveBeenCalledWith(key, file.id, 'DOWNLOAD', 'text/plain');
      expect(issued.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(60_000);
      await db.groupMember.update({
        where: { groupId_userId: { groupId, userId: member } },
        data: { status: 'LEFT' },
      });
      await expect(reader.contentAccess(member, book.id)).rejects.toMatchObject({ status: 404 });
      expect(accessUrl).toHaveBeenCalledTimes(1);
      await db.groupMember.update({
        where: { groupId_userId: { groupId, userId: member } },
        data: { status: 'ACTIVE' },
      });
    } finally {
      await db.groupBook.deleteMany({ where: { groupId, book: { contentFileId: file.id } } });
      await db.book.deleteMany({ where: { contentFileId: file.id } });
      await db.file.delete({ where: { id: file.id } });
      await db.uploadSession.delete({ where: { id: session.id } });
    }
  });

  it('derives lastReadAt from the current valid submissions and rolls back after void and delete', async () => {
    const book = await books.create(
      owner,
      { title: `阅读回落-${randomUUID()}`, contentText: '第一章' },
      `book-${randomUUID()}`,
    );
    const firstAt = new Date('2026-11-15T09:00:00.000Z');
    const secondAt = new Date('2026-11-16T09:00:00.000Z');
    const ids: string[] = [];
    const makeSubmission = async (userId: string, submittedAt: Date) => {
      const row = await db.checkinSubmission.create({
        data: {
          activityId,
          userId,
          targetDate: new Date('2026-11-16T00:00:00.000Z'),
          submittedAt,
          idempotencyKey: `read-${randomUUID()}`,
          requestHash: '0'.repeat(64),
          versions: {
            create: {
              versionNo: 1,
              bookId: book.id,
              bookTitle: book.title,
              changeType: 'CREATE',
              createdBy: userId,
            },
          },
        },
      });
      ids.push(row.id);
      return row.id;
    };
    try {
      const initialEvents = await db.outboxEvent.count();
      const initialDailyFacts = await db.userActivityDailyStat.count({
        where: { activityId, userId: owner },
      });
      expect((await books.read(owner, book.id)).lastReadAt).toBeNull();
      expect((await books.read(owner, book.id)).lastReadAt).toBeNull();
      expect(await db.outboxEvent.count()).toBe(initialEvents);
      expect(await db.userActivityDailyStat.count({ where: { activityId, userId: owner } })).toBe(
        initialDailyFacts,
      );
      const first = await makeSubmission(owner, firstAt);
      const second = await makeSubmission(owner, secondAt);
      await makeSubmission(member, new Date('2026-11-17T09:00:00.000Z'));
      expect((await books.read(owner, book.id)).lastReadAt).toEqual(secondAt);
      expect(
        (await books.mine(owner, { page: 1, pageSize: 20, title: book.title })).items[0].lastReadAt,
      ).toEqual(secondAt);
      const mine = await books.mine(owner, {
        page: 1,
        pageSize: 20,
        title: book.title,
        sort: 'RECENT_READ',
      });
      expect(mine.items[0].lastReadAt).toEqual(secondAt);
      await db.checkinSubmission.update({ where: { id: second }, data: { status: 'VOIDED' } });
      expect((await books.read(owner, book.id)).lastReadAt).toEqual(firstAt);
      expect(
        (await books.mine(owner, { page: 1, pageSize: 20, title: book.title })).items[0].lastReadAt,
      ).toEqual(firstAt);
      await db.checkinSubmission.update({
        where: { id: first },
        data: { status: 'DELETED', deletedAt: new Date() },
      });
      expect((await books.read(owner, book.id)).lastReadAt).toBeNull();
      expect(
        (await books.mine(owner, { page: 1, pageSize: 20, title: book.title })).items[0].lastReadAt,
      ).toBeNull();
      expect(
        (await books.mine(owner, { page: 1, pageSize: 20, title: book.title, sort: 'RECENT_READ' }))
          .items[0].lastReadAt,
      ).toBeNull();
    } finally {
      await db.checkinSubmissionVersion.deleteMany({ where: { submissionId: { in: ids } } });
      await db.checkinSubmission.deleteMany({ where: { id: { in: ids } } });
      await db.book.delete({ where: { id: book.id } });
    }
  });
});
