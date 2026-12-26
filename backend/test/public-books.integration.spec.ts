import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { ActivityStatus, ActivityType, PrismaClient } from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { BookService } from '../src/modules/book/book.service';
import { assertCheckinBook } from '../src/modules/checkin/checkin-book.policy';

jest.setTimeout(30_000);

describe('historical unmounted compatibility: M9-BE-05 public books', () => {
  const db = new PrismaClient();
  const books = new BookService(
    db as unknown as PrismaService,
    new AuditService(db as unknown as PrismaService),
  );
  const author = randomUUID(),
    reader = randomUUID(),
    staff = randomUUID(),
    activityId = randomUUID();
  const createdIds: string[] = [];
  const openTitle = `开放阅读-${randomUUID()}`;
  const pendingTitle = `待审核-${randomUUID()}`;
  const catalogTitle = `系统精选-${randomUUID()}`;

  beforeAll(async () => {
    await db.$connect();
    await db.user.createMany({
      data: [
        { id: author, openid: `public-book-${author}` },
        { id: reader, openid: `public-book-${reader}` },
        { id: staff, openid: `public-book-${staff}` },
      ],
    });
    await db.activity.create({
      data: {
        id: activityId,
        ownerId: reader,
        type: ActivityType.CHECKIN,
        status: ActivityStatus.PUBLISHED,
        title: '公开书阅读',
        startAt: new Date(),
      },
    });
  });

  afterAll(async () => {
    await db.auditLog.deleteMany({
      where: {
        OR: [
          { actorId: { in: [author, reader, staff] } },
          { targetType: 'Book', targetId: { in: createdIds } },
        ],
      },
    });
    await db.activityBookBinding.deleteMany({ where: { activityId } });
    await db.book.deleteMany({ where: { id: { in: createdIds } } });
    await db.activity.deleteMany({ where: { id: activityId } });
    await db.user.deleteMany({ where: { id: { in: [author, reader, staff] } } });
    await db.$disconnect();
  });

  it('keeps a private book hidden until approval and stops new references after withdrawal', async () => {
    const book = await books.create(
      author,
      { title: openTitle, contentText: 'private body' },
      `book-${randomUUID()}`,
    );
    createdIds.push(book.id);
    expect((await books.discover({ page: 1, pageSize: 20, title: openTitle })).total).toBe(0);
    await expect(books.bind(reader, activityId, book.id)).rejects.toMatchObject({ status: 404 });
    await books.requestPublication(author, book.id);
    expect((await books.discover({ page: 1, pageSize: 20, title: openTitle })).total).toBe(0);
    await books.reviewByUser(staff, book.id, { decision: 'APPROVE' });
    const listing = await books.discover({ page: 1, pageSize: 20, title: openTitle });
    expect(listing.items[0]).not.toHaveProperty('contentText');
    expect(listing.total).toBe(1);
    await books.bind(reader, activityId, book.id);
    await db.$transaction((tx) => assertCheckinBook(tx, activityId, null, reader, book.id));
    await books.withdrawPublication(author, book.id);
    expect((await books.discover({ page: 1, pageSize: 20, title: openTitle })).total).toBe(0);
    await expect(
      db.$transaction((tx) => assertCheckinBook(tx, activityId, null, reader, book.id)),
    ).rejects.toMatchObject({ status: 400 });
    expect(await db.activityBookBinding.count({ where: { activityId, bookId: book.id } })).toBe(1);
  });

  it('rejects unapproved books and keeps catalog creation idempotent', async () => {
    const pending = await books.create(author, { title: pendingTitle }, `book-${randomUUID()}`);
    createdIds.push(pending.id);
    await expect(books.requestPublication(reader, pending.id)).rejects.toMatchObject({
      status: 404,
    });
    await books.requestPublication(author, pending.id);
    await books.reviewByUser(staff, pending.id, { decision: 'REJECT' });
    expect((await books.discover({ page: 1, pageSize: 20, title: pendingTitle })).total).toBe(0);
    const key = `catalog-${randomUUID()}`;
    const first = await books.createCatalog(staff, { title: catalogTitle }, key);
    createdIds.push(first.id);
    const retry = await books.createCatalog(staff, { title: catalogTitle }, key);
    expect(retry.id).toBe(first.id);
    await expect(books.createCatalog(staff, { title: '别的书' }, key)).rejects.toMatchObject({
      status: 409,
    });
    expect(
      (await books.discover({ page: 1, pageSize: 20, title: catalogTitle })).items[0].source,
    ).toBe('CATALOG');
  });
});
