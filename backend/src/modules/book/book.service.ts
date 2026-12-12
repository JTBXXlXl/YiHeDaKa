import { createHash, randomUUID } from 'node:crypto';
import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import {
  ActivityFrequencyType,
  ActivityJoinPolicy,
  ActivityMemberRole,
  ActivityMemberStatus,
  ActivityStatus,
  ActivityType,
  ActivityVisibility,
  BookStatus,
  BookReviewStatus,
  BookSource,
  BookVisibility,
  FileStatus,
  GroupMemberStatus,
  GroupRole,
  GroupStatus,
  Prisma,
  UploadCategory,
} from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { StorageGateway } from '../file/storage.gateway';
import { BookPreviewService } from './book-preview.service';
import {
  BookPageDto,
  CatalogBookDto,
  CreateBookDto,
  MyBooksQueryDto,
  ReviewBookDto,
} from './book.dto';

const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '资源不存在', HttpStatus.NOT_FOUND);
const forbidden = () => new AppException(ErrorCode.FORBIDDEN, '无操作权限', HttpStatus.FORBIDDEN);
const conflict = () => new AppException(ErrorCode.CONFLICT, '状态冲突', HttpStatus.CONFLICT);
const invalid = () =>
  new AppException(ErrorCode.VALIDATION_FAILED, '请求参数校验失败', HttpStatus.BAD_REQUEST);
const keyPattern = /^[A-Za-z0-9._-]{8,80}$/;
const view = (book: {
  id: string;
  title: string;
  author: string | null;
  isbn: string | null;
  coverFileId: string | null;
  coverObjectKey: string | null;
  groupId: string | null;
  contentFileId: string | null;
  contentText: string | null;
  source: string;
  status: string;
  visibility: string;
  reviewStatus: string;
  createdByUserId: string | null;
  createdAt: Date;
}) => ({
  id: book.id,
  title: book.title,
  author: book.author,
  isbn: book.isbn,
  coverFileId: book.coverFileId,
  coverUrl: book.coverObjectKey ? `/api/v1/books/${book.id}/cover` : null,
  groupId: book.groupId,
  contentFileId: book.contentFileId,
  contentText: book.contentText,
  source: book.source,
  status: book.status,
  visibility: book.visibility,
  reviewStatus: book.reviewStatus,
  createdByUserId: book.createdByUserId,
  createdAt: book.createdAt,
});

@Injectable()
export class BookService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
    @Optional() private readonly storage?: StorageGateway,
    @Optional() private readonly previews?: BookPreviewService,
  ) {}

  async personalReadingContext(userId: string, bookId: string) {
    await this.read(userId, bookId);
    const activityId = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}), hashtext('personal-reading'))::text`;
      const existing = await tx.activity.findUnique({
        where: { ownerId_creationKey: { ownerId: userId, creationKey: 'personal-reading-v1' } },
      });
      if (existing) return existing.id;
      const activity = await tx.activity.create({
        data: {
          ownerId: userId,
          creationKey: 'personal-reading-v1',
          type: ActivityType.CHECKIN,
          title: '个人阅读',
          timezone: 'Asia/Shanghai',
          startAt: new Date('2020-01-01T00:00:00.000Z'),
          joinPolicy: ActivityJoinPolicy.APPROVAL,
          visibility: ActivityVisibility.PRIVATE,
          status: ActivityStatus.PUBLISHED,
          publishedAt: new Date(),
        },
      });
      await tx.activityRule.create({
        data: {
          activityId: activity.id,
          frequencyType: ActivityFrequencyType.DAILY,
          dailySubmissionLimit: 10,
          allowViewOthers: false,
          contentRule: {
            text: { enabled: true, required: false, maxLength: 5000 },
            image: { enabled: false, required: false, maxCount: 9 },
            file: { enabled: false, required: false, maxCount: 5 },
            audio: {
              enabled: true,
              required: false,
              maxCount: 1,
              minDurationMs: 3000,
              maxDurationMs: 600000,
            },
            minimumContentTypes: 1,
          },
        },
      });
      await tx.activityMember.create({
        data: {
          activityId: activity.id,
          userId,
          role: ActivityMemberRole.OWNER,
          status: ActivityMemberStatus.ACTIVE,
          joinedAt: new Date(),
        },
      });
      return activity.id;
    });
    return { activityId, minDurationMs: 3000, maxDurationMs: 600000 };
  }

  private async log(
    tx: Prisma.TransactionClient,
    actorId: string,
    action: string,
    targetType: string,
    targetId: string,
    requestId: string,
    bookId?: string,
  ) {
    await this.audit.write(
      {
        actorId,
        action,
        targetType,
        targetId,
        requestId,
        ...(bookId ? { metadata: { bookId } } : {}),
      },
      tx,
    );
  }

  async create(
    userId: string,
    input: CreateBookDto,
    key?: string,
    requestId = 'unknown',
    cover?: { buffer: Buffer; mimetype: string },
    groupId?: string,
  ) {
    if (!key || !keyPattern.test(key)) throw invalid();
    const title = input.title.trim();
    const author = input.author?.trim() || null;
    const isbn = input.isbn?.replaceAll('-', '') || null;
    const contentText = input.contentText?.trim() || null;
    if (
      !title ||
      [...title].length > 100 ||
      (author && [...author].length > 100) ||
      (isbn && !/^(?:\d{10}|\d{13})$/.test(isbn)) ||
      (input.contentText !== undefined && !contentText) ||
      (contentText !== null && [...contentText].length > 100000) ||
      (contentText !== null && input.contentFileId !== undefined)
    )
      throw invalid();
    if (cover && input.coverFileId) throw invalid();
    let extension: 'png' | 'jpg' | 'webp' | undefined;
    if (cover) {
      if (cover.buffer.length < 8 || cover.buffer.length > 10 * 1024 * 1024) throw invalid();
      if (
        cover.mimetype === 'image/png' &&
        cover.buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
      )
        extension = 'png';
      else if (
        cover.mimetype === 'image/jpeg' &&
        cover.buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
      )
        extension = 'jpg';
      else if (
        cover.mimetype === 'image/webp' &&
        cover.buffer.toString('ascii', 0, 4) === 'RIFF' &&
        cover.buffer.toString('ascii', 8, 12) === 'WEBP'
      )
        extension = 'webp';
      else throw invalid();
    }
    const payload = {
      title,
      author,
      isbn,
      coverFileId: input.coverFileId ?? null,
      contentFileId: input.contentFileId ?? null,
      contentText,
    };
    const hash = createHash('sha256')
      .update(
        JSON.stringify({
          ...payload,
          groupId: groupId ?? null,
          coverSha256: cover ? createHash('sha256').update(cover.buffer).digest('hex') : null,
        }),
      )
      .digest('hex');
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
      if (groupId) await this.groupActor(tx, groupId, userId, true);
      const existing = await tx.book.findUnique({
        where: { createdByUserId_creationKey: { createdByUserId: userId, creationKey: key } },
      });
      if (existing) {
        if (existing.creationHash !== hash) throw conflict();
        return view(existing);
      }
      if (input.coverFileId) {
        const cover = await tx.file.findUnique({ where: { id: input.coverFileId } });
        if (
          !cover ||
          cover.ownerId !== userId ||
          cover.category !== UploadCategory.IMAGE ||
          (cover.status !== FileStatus.UPLOADED && cover.status !== FileStatus.BOUND)
        )
          throw hidden();
        await tx.file.updateMany({
          where: { id: input.coverFileId, status: FileStatus.UPLOADED },
          data: { status: FileStatus.BOUND },
        });
      }
      if (input.contentFileId) {
        const content = await tx.file.findUnique({ where: { id: input.contentFileId } });
        const allowedDocument =
          content?.category === UploadCategory.DOCUMENT &&
          [
            'application/pdf',
            'text/plain',
            'application/msword',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          ].includes(content.mimeType.toLowerCase());
        if (
          !content ||
          content.ownerId !== userId ||
          (!allowedDocument && content.category !== UploadCategory.IMAGE) ||
          (content.status !== FileStatus.UPLOADED && content.status !== FileStatus.BOUND)
        )
          throw hidden();
        await tx.file.updateMany({
          where: { id: input.contentFileId, status: FileStatus.UPLOADED },
          data: { status: FileStatus.BOUND },
        });
      }
      const id = randomUUID();
      const coverObjectKey =
        cover && extension && this.storage
          ? await this.storage.putBookCover(id, extension, cover.mimetype, cover.buffer)
          : null;
      if (cover && !coverObjectKey) throw invalid();
      const created = await tx.book.create({
        data: {
          id,
          ...payload,
          groupId: groupId ?? null,
          coverObjectKey,
          createdByUserId: userId,
          creationKey: key,
          creationHash: hash,
        },
      });
      if (groupId)
        await tx.groupBook.create({ data: { groupId, bookId: created.id, addedByUserId: userId } });
      await this.log(tx, userId, 'BOOK_CREATED', 'Book', created.id, requestId);
      return view(created);
    });
  }

  createInGroup(
    userId: string,
    groupId: string,
    input: CreateBookDto,
    key?: string,
    requestId = 'unknown',
    cover?: { buffer: Buffer; mimetype: string },
  ) {
    return this.create(userId, input, key, requestId, cover, groupId);
  }

  async cover(userId: string, id: string) {
    const book = await this.db.book.findUnique({ where: { id } });
    if (!book || !book.coverObjectKey || !this.storage) throw hidden();
    if (
      book.createdByUserId !== userId &&
      !(
        book.visibility === BookVisibility.PUBLIC &&
        book.reviewStatus === BookReviewStatus.APPROVED &&
        book.status === BookStatus.ACTIVE
      )
    ) {
      const shared = await this.db.groupBook.findFirst({
        where: {
          bookId: id,
          group: {
            status: GroupStatus.ACTIVE,
            members: { some: { userId, status: GroupMemberStatus.ACTIVE } },
          },
        },
      });
      if (!shared) throw hidden();
    }
    const bytes = await this.storage.readBookCover(book.coverObjectKey);
    const mimeType = book.coverObjectKey.endsWith('.png')
      ? 'image/png'
      : book.coverObjectKey.endsWith('.jpg')
        ? 'image/jpeg'
        : 'image/webp';
    return { bytes, mimeType };
  }

  /** Recheck access on every open; a shelf or activity binding is not a permanent grant. */
  async read(userId: string, id: string) {
    const book = await this.db.book.findUnique({ where: { id }, include: { contentFile: true } });
    if (!book || book.status !== BookStatus.ACTIVE) throw hidden();
    let allowed = book.createdByUserId === userId;
    if (
      !allowed &&
      book.visibility === BookVisibility.PUBLIC &&
      book.reviewStatus === BookReviewStatus.APPROVED
    )
      allowed = true;
    if (!allowed) {
      const shared = await this.db.groupBook.findFirst({
        where: {
          bookId: id,
          group: {
            status: GroupStatus.ACTIVE,
            members: { some: { userId, status: GroupMemberStatus.ACTIVE } },
          },
        },
      });
      allowed = Boolean(shared);
    }
    if (!allowed) {
      const binding = await this.db.activityBookBinding.findFirst({
        where: {
          bookId: id,
          activity: {
            status: ActivityStatus.PUBLISHED,
            members: { some: { userId, status: 'ACTIVE' } },
            OR: [
              { groupId: null },
              {
                group: {
                  status: GroupStatus.ACTIVE,
                  members: { some: { userId, status: GroupMemberStatus.ACTIVE } },
                },
              },
            ],
          },
        },
      });
      allowed = Boolean(binding);
    }
    if (!allowed) throw hidden();
    const file = book.contentFile;
    if (
      file &&
      (file.status !== FileStatus.BOUND ||
        file.auditStatus === 'REJECTED' ||
        (file.auditStatus !== 'PASSED' && file.ownerId !== userId))
    )
      throw hidden();
    const recent = await this.db.$queryRaw<Array<{ lastReadAt: Date | null }>>`
      SELECT MAX(s.submitted_at) AS "lastReadAt"
      FROM checkin_submissions s
      JOIN checkin_submission_versions v ON v.submission_id = s.id AND v.version_no = s.current_version
      WHERE s.user_id = ${userId}::uuid AND s.deleted_at IS NULL
        AND s.status = 'VALID'::"SubmissionStatus" AND v.book_id = ${id}::uuid
    `;
    return {
      ...view(book),
      lastReadAt: recent[0]?.lastReadAt ?? null,
      contentFile: file ? { mimeType: file.mimeType, originalName: file.originalName } : null,
    };
  }

  async contentAccess(userId: string, id: string) {
    const book = await this.read(userId, id);
    if (!book.contentFileId || !this.storage || !book.contentFile) throw hidden();
    const file = await this.db.file.findUnique({ where: { id: book.contentFileId } });
    if (!file) throw hidden();
    const object = await this.storage.head(file.objectKey);
    if (
      !object ||
      object.sizeBytes !== Number(file.sizeBytes) ||
      object.mimeType.toLowerCase() !== file.mimeType.toLowerCase() ||
      (file.etag && object.etag && file.etag !== object.etag)
    )
      throw hidden();
    return {
      ...this.storage.accessUrl(file.objectKey, file.id, 'DOWNLOAD', file.mimeType),
      mimeType: file.mimeType,
      originalName: file.originalName,
    };
  }

  /** Same auth as /read; converts PDF/DOC/DOCX to page PNGs; does not write lastReadAt. */
  async contentPreview(userId: string, id: string) {
    const book = await this.read(userId, id);
    if (!book.contentFileId || !this.storage || !this.previews || !book.contentFile) throw hidden();
    const file = await this.db.file.findUnique({ where: { id: book.contentFileId } });
    if (!file) throw hidden();
    const object = await this.storage.head(file.objectKey);
    if (
      !object ||
      object.sizeBytes !== Number(file.sizeBytes) ||
      object.mimeType.toLowerCase() !== file.mimeType.toLowerCase() ||
      (file.etag && object.etag && file.etag !== object.etag)
    )
      throw hidden();
    const ensured = await this.previews.ensurePreviewPages({
      bookId: book.id,
      contentFileId: file.id,
      objectKey: file.objectKey,
      mimeType: file.mimeType,
      originalName: file.originalName,
      etag: file.etag,
      sizeBytes: file.sizeBytes,
    });
    const pages = this.previews.issuePageUrls(ensured.objectKeys);
    return {
      pageCount: ensured.pageCount,
      pages,
      mimeType: file.mimeType,
      originalName: file.originalName,
      truncated: ensured.truncated,
    };
  }

  async mine(userId: string, query: MyBooksQueryDto) {
    const where: Prisma.BookWhereInput = {
      createdByUserId: userId,
      groupId: null,
      ...(query.title?.trim()
        ? { title: { contains: query.title.trim(), mode: 'insensitive' } }
        : {}),
    };
    if (query.sort === 'RECENT_READ') {
      const total = await this.db.book.count({ where });
      const titleFilter = query.title?.trim()
        ? Prisma.sql`AND b.title ILIKE ${`%${query.title.trim()}%`}`
        : Prisma.empty;
      const recent = await this.db.$queryRaw<Array<{ id: string; lastReadAt: Date | null }>>`
        SELECT b.id, MAX(s.submitted_at) AS "lastReadAt"
        FROM books b
        LEFT JOIN checkin_submission_versions v ON v.book_id = b.id
        AND v.version_no = (
          SELECT s2.current_version FROM checkin_submissions s2
          WHERE s2.id = v.submission_id AND s2.user_id = ${userId}::uuid
          AND s2.deleted_at IS NULL AND s2.status = 'VALID'::"SubmissionStatus"
        )
        LEFT JOIN checkin_submissions s ON s.id = v.submission_id
        WHERE b.created_by_user_id = ${userId}::uuid AND b.group_id IS NULL ${titleFilter}
        GROUP BY b.id
        ORDER BY "lastReadAt" DESC NULLS LAST, b.created_at DESC, b.id DESC
        LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}
      `;
      const rows = await this.db.book.findMany({
        where: { id: { in: recent.map((item) => item.id) } },
      });
      const byId = new Map(rows.map((book) => [book.id, book]));
      return {
        items: recent.map((item) => ({ ...view(byId.get(item.id)!), lastReadAt: item.lastReadAt })),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    }
    const [total, rows] = await this.db.$transaction([
      this.db.book.count({ where }),
      this.db.book.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    const ids = rows.map((book) => book.id);
    const recent = ids.length
      ? await this.db.$queryRaw<Array<{ bookId: string; lastReadAt: Date }>>`
          SELECT v.book_id AS "bookId", MAX(s.submitted_at) AS "lastReadAt"
          FROM checkin_submission_versions v
          JOIN checkin_submissions s ON s.id = v.submission_id AND s.current_version = v.version_no
          WHERE v.book_id = ANY(ARRAY[${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))}])
            AND s.user_id = ${userId}::uuid AND s.deleted_at IS NULL
            AND s.status = 'VALID'::"SubmissionStatus"
          GROUP BY v.book_id
        `
      : [];
    const lastReadAt = new Map(recent.map((item) => [item.bookId, item.lastReadAt]));
    return {
      items: rows.map((book) => ({ ...view(book), lastReadAt: lastReadAt.get(book.id) ?? null })),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async discover(query: MyBooksQueryDto) {
    const where: Prisma.BookWhereInput = {
      status: BookStatus.ACTIVE,
      visibility: BookVisibility.PUBLIC,
      reviewStatus: BookReviewStatus.APPROVED,
      ...(query.title?.trim()
        ? { title: { contains: query.title.trim(), mode: 'insensitive' } }
        : {}),
    };
    const [total, rows] = await this.db.$transaction([
      this.db.book.count({ where }),
      this.db.book.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      items: rows.map((book) => ({
        id: book.id,
        title: book.title,
        author: book.author,
        isbn: book.isbn,
        source: book.source,
        createdAt: book.createdAt,
      })),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async requestPublication(userId: string, id: string, requestId = 'unknown') {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM books WHERE id=${id}::uuid FOR UPDATE`;
      const book = await tx.book.findUnique({ where: { id } });
      if (!book || book.createdByUserId !== userId || book.source === BookSource.CATALOG)
        throw hidden();
      if (book.status !== BookStatus.ACTIVE) throw conflict();
      if (
        book.reviewStatus === BookReviewStatus.PENDING ||
        book.reviewStatus === BookReviewStatus.APPROVED
      )
        return view(book);
      const updated = await tx.book.update({
        where: { id },
        data: {
          visibility: BookVisibility.PRIVATE,
          reviewStatus: BookReviewStatus.PENDING,
          reviewedAt: null,
          reviewedByAdminId: null,
        },
      });
      await this.log(tx, userId, 'BOOK_PUBLICATION_REQUESTED', 'Book', id, requestId);
      return view(updated);
    });
  }

  async withdrawPublication(userId: string, id: string, requestId = 'unknown') {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM books WHERE id=${id}::uuid FOR UPDATE`;
      const book = await tx.book.findUnique({ where: { id } });
      if (!book || book.createdByUserId !== userId || book.source === BookSource.CATALOG)
        throw hidden();
      if (
        book.visibility === BookVisibility.PRIVATE &&
        book.reviewStatus === BookReviewStatus.WITHDRAWN
      )
        return view(book);
      const updated = await tx.book.update({
        where: { id },
        data: { visibility: BookVisibility.PRIVATE, reviewStatus: BookReviewStatus.WITHDRAWN },
      });
      await this.log(tx, userId, 'BOOK_PUBLICATION_WITHDRAWN', 'Book', id, requestId);
      return view(updated);
    });
  }

  async review(adminId: string, id: string, input: ReviewBookDto, requestId = 'unknown') {
    return this.applyReview({ adminId }, id, input, requestId);
  }

  async reviewByUser(userId: string, id: string, input: ReviewBookDto, requestId = 'unknown') {
    return this.applyReview({ userId }, id, input, requestId);
  }

  private async applyReview(
    actor: { adminId?: string; userId?: string },
    id: string,
    input: ReviewBookDto,
    requestId: string,
  ) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM books WHERE id=${id}::uuid FOR UPDATE`;
      const book = await tx.book.findUnique({ where: { id } });
      if (
        !book ||
        book.reviewStatus !== BookReviewStatus.PENDING ||
        book.status !== BookStatus.ACTIVE
      )
        throw conflict();
      const approved = input.decision === 'APPROVE';
      const updated = await tx.book.update({
        where: { id },
        data: {
          visibility: approved ? BookVisibility.PUBLIC : BookVisibility.PRIVATE,
          reviewStatus: approved ? BookReviewStatus.APPROVED : BookReviewStatus.REJECTED,
          reviewedAt: new Date(),
          reviewedByAdminId: actor.adminId ?? book.reviewedByAdminId,
          reviewedByUserId: actor.userId ?? book.reviewedByUserId,
        },
      });
      await this.audit.write(
        {
          actorId: actor.userId,
          action: approved ? 'BOOK_PUBLICATION_APPROVED' : 'BOOK_PUBLICATION_REJECTED',
          targetType: 'Book',
          targetId: id,
          requestId,
          metadata: {
            adminId: actor.adminId ?? '',
            userId: actor.userId ?? '',
          },
        },
        tx,
      );
      return view(updated);
    });
  }

  async createCatalog(userId: string, input: CatalogBookDto, key?: string, requestId = 'unknown') {
    if (!key || !keyPattern.test(key)) throw invalid();
    const title = input.title.trim();
    const author = input.author?.trim() || null;
    const isbn = input.isbn?.replaceAll('-', '') || null;
    if (
      !title ||
      [...title].length > 100 ||
      (author && [...author].length > 100) ||
      (isbn && !/^(?:\d{10}|\d{13})$/.test(isbn))
    )
      throw invalid();
    const hash = createHash('sha256').update(JSON.stringify({ title, author, isbn })).digest('hex');
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text`;
      const existing = await tx.book.findFirst({
        where: { source: BookSource.CATALOG, creationKey: key },
      });
      if (existing) {
        if (existing.creationHash !== hash) throw conflict();
        return view(existing);
      }
      const book = await tx.book.create({
        data: {
          title,
          author,
          isbn,
          source: BookSource.CATALOG,
          visibility: BookVisibility.PUBLIC,
          reviewStatus: BookReviewStatus.APPROVED,
          reviewedAt: new Date(),
          reviewedByUserId: userId,
          creationKey: key,
          creationHash: hash,
        },
      });
      await this.audit.write(
        {
          actorId: userId,
          action: 'CATALOG_BOOK_CREATED',
          targetType: 'Book',
          targetId: book.id,
          requestId,
          metadata: { userId },
        },
        tx,
      );
      return view(book);
    });
  }

  async archive(userId: string, id: string, requestId = 'unknown') {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM books WHERE id = ${id}::uuid FOR UPDATE`;
      const book = await tx.book.findUnique({ where: { id } });
      if (!book || book.createdByUserId !== userId) throw hidden();
      if (book.status === BookStatus.ARCHIVED) return view(book);
      const archived = await tx.book.update({
        where: { id },
        data: { status: BookStatus.ARCHIVED },
      });
      await this.log(tx, userId, 'BOOK_ARCHIVED', 'Book', id, requestId);
      return view(archived);
    });
  }

  private async groupActor(
    tx: Prisma.TransactionClient,
    groupId: string,
    userId: string,
    writable = false,
  ) {
    const group = await tx.group.findUnique({ where: { id: groupId } });
    const member = await tx.groupMember.findUnique({
      where: { groupId_userId: { groupId, userId } },
    });
    if (!group || !member || member.status !== GroupMemberStatus.ACTIVE) throw hidden();
    if (writable && group.status !== GroupStatus.ACTIVE) throw conflict();
    return member;
  }

  async groupBooks(userId: string, groupId: string, page: BookPageDto) {
    await this.groupActor(this.db, groupId, userId);
    const where = { groupId };
    const [total, rows] = await this.db.$transaction([
      this.db.groupBook.count({ where }),
      this.db.groupBook.findMany({
        where,
        include: { book: true },
        orderBy: [{ addedAt: 'desc' }, { bookId: 'desc' }],
        skip: (page.page - 1) * page.pageSize,
        take: page.pageSize,
      }),
    ]);
    return {
      items: rows.map((row) => view(row.book)),
      page: page.page,
      pageSize: page.pageSize,
      total,
    };
  }

  async addToGroup(userId: string, groupId: string, bookId: string, requestId = 'unknown') {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM groups WHERE id = ${groupId}::uuid FOR UPDATE`;
      await this.groupActor(tx, groupId, userId, true);
      await tx.$queryRaw`SELECT id FROM books WHERE id = ${bookId}::uuid FOR UPDATE`;
      const book = await tx.book.findUnique({ where: { id: bookId } });
      if (!book || book.status !== BookStatus.ACTIVE) throw hidden();
      if (book.reviewStatus === BookReviewStatus.WITHDRAWN && book.createdByUserId !== userId)
        throw hidden();
      if (book.groupId && book.groupId !== groupId) throw hidden();
      if (
        book.createdByUserId !== userId &&
        !(
          book.visibility === BookVisibility.PUBLIC &&
          book.reviewStatus === BookReviewStatus.APPROVED
        )
      ) {
        const already = await tx.groupBook.findUnique({
          where: { groupId_bookId: { groupId, bookId } },
        });
        if (!already) throw hidden();
      }
      const existing = await tx.groupBook.findUnique({
        where: { groupId_bookId: { groupId, bookId } },
      });
      await tx.groupBook.upsert({
        where: { groupId_bookId: { groupId, bookId } },
        create: { groupId, bookId, addedByUserId: userId },
        update: {},
      });
      if (!existing)
        await this.log(tx, userId, 'GROUP_BOOK_ADDED', 'Group', groupId, requestId, bookId);
      return view(book);
    });
  }

  async removeFromGroup(userId: string, groupId: string, bookId: string, requestId = 'unknown') {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM groups WHERE id = ${groupId}::uuid FOR UPDATE`;
      const actor = await this.groupActor(tx, groupId, userId, true);
      const row = await tx.groupBook.findUnique({ where: { groupId_bookId: { groupId, bookId } } });
      if (!row) throw hidden();
      if (
        row.addedByUserId !== userId &&
        actor.role !== GroupRole.OWNER &&
        actor.role !== GroupRole.ADMIN
      )
        throw forbidden();
      await tx.groupBook.delete({ where: { groupId_bookId: { groupId, bookId } } });
      await this.log(tx, userId, 'GROUP_BOOK_REMOVED', 'Group', groupId, requestId, bookId);
      return { removed: true };
    });
  }

  private async activityAccess(
    tx: Prisma.TransactionClient,
    activityId: string,
    userId: string,
    write = false,
  ) {
    const activity = await tx.activity.findUnique({ where: { id: activityId } });
    if (!activity) throw hidden();
    if (activity.groupId) await this.groupActor(tx, activity.groupId, userId);
    else {
      const member = await tx.activityMember.findUnique({
        where: { activityId_userId: { activityId, userId } },
      });
      if (activity.ownerId !== userId && member?.status !== 'ACTIVE') throw hidden();
    }
    if (write) {
      if (activity.ownerId !== userId) throw forbidden();
      if (
        activity.type !== ActivityType.CHECKIN ||
        (activity.status !== ActivityStatus.DRAFT && activity.status !== ActivityStatus.PUBLISHED)
      )
        throw conflict();
      if (activity.groupId) await this.groupActor(tx, activity.groupId, userId, true);
    } else if (activity.status === ActivityStatus.DRAFT && activity.ownerId !== userId) {
      throw hidden();
    }
    return activity;
  }

  async activityBooks(userId: string, activityId: string, page: BookPageDto) {
    await this.activityAccess(this.db, activityId, userId);
    const where = { activityId };
    const [total, rows] = await this.db.$transaction([
      this.db.activityBookBinding.count({ where }),
      this.db.activityBookBinding.findMany({
        where,
        include: { book: true },
        orderBy: [{ boundAt: 'desc' }, { bookId: 'desc' }],
        skip: (page.page - 1) * page.pageSize,
        take: page.pageSize,
      }),
    ]);
    return {
      items: rows.map((row) => view(row.book)),
      page: page.page,
      pageSize: page.pageSize,
      total,
    };
  }

  async bind(userId: string, activityId: string, bookId: string, requestId = 'unknown') {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM activities WHERE id = ${activityId}::uuid FOR UPDATE`;
      const activity = await this.activityAccess(tx, activityId, userId, true);
      const existing = await tx.activityBookBinding.findUnique({
        where: { activityId_bookId: { activityId, bookId } },
      });
      if (existing) return view(await tx.book.findUniqueOrThrow({ where: { id: bookId } }));
      const count = await tx.activityBookBinding.count({ where: { activityId } });
      if (count >= 50) throw invalid();
      await tx.$queryRaw`SELECT id FROM books WHERE id = ${bookId}::uuid FOR UPDATE`;
      const book = await tx.book.findUnique({ where: { id: bookId } });
      if (!book || book.status !== BookStatus.ACTIVE) throw hidden();
      if (book.reviewStatus === BookReviewStatus.WITHDRAWN && book.createdByUserId !== userId)
        throw hidden();
      const inGroup = activity.groupId
        ? await tx.groupBook.findUnique({
            where: { groupId_bookId: { groupId: activity.groupId, bookId } },
          })
        : null;
      const publicBook =
        book.visibility === BookVisibility.PUBLIC &&
        book.reviewStatus === BookReviewStatus.APPROVED;
      if (
        activity.groupId
          ? !inGroup && !publicBook
          : (book.groupId !== null && !publicBook) ||
            (book.createdByUserId !== userId && !publicBook)
      )
        throw hidden();
      await tx.activityBookBinding.create({ data: { activityId, bookId, boundByUserId: userId } });
      await this.log(tx, userId, 'ACTIVITY_BOOK_BOUND', 'Activity', activityId, requestId, bookId);
      return view(book);
    });
  }

  async unbind(userId: string, activityId: string, bookId: string, requestId = 'unknown') {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM activities WHERE id = ${activityId}::uuid FOR UPDATE`;
      await this.activityAccess(tx, activityId, userId, true);
      const deleted = await tx.activityBookBinding.deleteMany({ where: { activityId, bookId } });
      if (deleted.count)
        await this.log(
          tx,
          userId,
          'ACTIVITY_BOOK_UNBOUND',
          'Activity',
          activityId,
          requestId,
          bookId,
        );
      return { removed: deleted.count > 0 };
    });
  }
}
