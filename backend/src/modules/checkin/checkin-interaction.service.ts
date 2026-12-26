import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FileStatus, Prisma } from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { EnvironmentVariables } from '../../config/environment';
import { isLiveMediaVisibleToOthers } from '../file/wechat-media-support.policy';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { FileService } from '../file/file.service';
import { displayFilename } from '../file/filename-display.policy';
import { InboxService } from '../notification/inbox.service';
import { ContentSafetyService } from '../content-safety/content-safety.service';

const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '记录不存在', HttpStatus.NOT_FOUND);
const invalid = (message: string) =>
  new AppException(ErrorCode.VALIDATION_FAILED, message, HttpStatus.BAD_REQUEST);
const conflict = () =>
  new AppException(ErrorCode.CONFLICT, '幂等键与原请求冲突', HttpStatus.CONFLICT);
const keyPattern = /^[A-Za-z0-9_-]{8,80}$/;
type Kind = 'comment' | 'review';
type Item = {
  id: string;
  authorId: string;
  content: string;
  createdAt: Date;
  deletedAt: Date | null;
  parentId?: string | null;
  rootId?: string | null;
  files?: InteractionFile[];
  audio?: { fileId: string; durationMs: number; canPlay: boolean } | null;
};
type InteractionFile = {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  category: string;
  status: string;
  videoDurationMs: number | null;
  audioDurationMs: number | null;
  coverStatus: string | null;
};

@Injectable()
export class CheckinInteractionService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
    private readonly inbox: InboxService,
    private readonly files: FileService,
    private readonly safety: ContentSafetyService,
    private readonly config?: ConfigService<EnvironmentVariables, true>,
  ) {}

  private async permission(tx: Prisma.TransactionClient, id: string, actorId: string) {
    await tx.$queryRaw`SELECT id FROM checkin_submissions WHERE id=${id}::uuid FOR SHARE`;
    const row = await tx.checkinSubmission.findUnique({
      where: { id },
      include: {
        activity: {
          include: {
            rule: true,
            members: { where: { userId: actorId } },
            group: { include: { members: { where: { userId: actorId } } } },
          },
        },
      },
    });
    if (!row || row.status !== 'VALID' || row.activity.type !== 'CHECKIN') throw hidden();
    const activity = row.activity;
    const gm = activity.group?.members[0];
    if (activity.group) {
      if (activity.group.status !== 'ACTIVE' || gm?.status !== 'ACTIVE') throw hidden();
      const author = await tx.groupMember.findUnique({
        where: { groupId_userId: { groupId: activity.groupId!, userId: row.userId } },
      });
      if (author?.status !== 'ACTIVE') throw hidden();
    } else if (activity.members[0]?.status !== 'ACTIVE') throw hidden();
    const moderator = Boolean(activity.group && (gm?.role === 'OWNER' || gm?.role === 'ADMIN'));
    const visible =
      row.userId === actorId ||
      moderator ||
      Boolean(activity.group) ||
      activity.ownerId === actorId ||
      activity.rule?.allowViewOthers === true;
    if (!visible) throw hidden();
    const [screened] = await tx.$queryRaw<Array<{ blocked: boolean }>>`
      SELECT EXISTS(SELECT 1 FROM content_reports h WHERE h.target_type='CHECKIN_SUBMISSION'
        AND h.target_id=${id}::uuid AND h.status='RESOLVED' AND h.action IN ('HIDE','DELETE_SOFT')) AS blocked`;
    if (screened.blocked && row.userId !== actorId && !moderator && activity.ownerId !== actorId)
      throw hidden();
    return { row, moderator, activity };
  }

  private normalizeContent(value: string | undefined, fileCount: number) {
    const content = (value ?? '').trim();
    if ([...content].length > 500) throw invalid('内容最多 500 字');
    if (!content && fileCount < 1) throw invalid('请填写内容或添加附件');
    return content;
  }

  private normalizeFileIds(fileIds: string[] | undefined) {
    const ids = [...new Set(fileIds ?? [])];
    if (ids.length > 9) throw invalid('点评/评论附件最多 9 个');
    if (ids.some((id) => !/^[0-9a-f-]{36}$/i.test(id))) throw invalid('附件 ID 无效');
    return ids;
  }

  async assertReadable(id: string, actorId: string): Promise<void> {
    await this.db.$transaction(async (tx) => {
      await this.permission(tx, id, actorId);
    });
  }

  async like(id: string, actorId: string, active: boolean, requestId: string) {
    return this.db.$transaction(async (tx) => {
      const { activity, row } = await this.permission(tx, id, actorId);
      if (active && !activity.interactionEnabled) {
        const previous = await tx.checkinLike.findUnique({
          where: { submissionId_userId: { submissionId: id, userId: actorId } },
        });
        if (!previous)
          throw new AppException(ErrorCode.FORBIDDEN, '圈主已关闭互动', HttpStatus.FORBIDDEN);
      }
      let changed: number;
      if (active) {
        changed = await tx.$executeRaw`INSERT INTO checkin_likes (id, submission_id, user_id)
          VALUES (gen_random_uuid(), ${id}::uuid, ${actorId}::uuid)
          ON CONFLICT (submission_id, user_id) DO NOTHING`;
      } else {
        changed = await tx.$executeRaw`DELETE FROM checkin_likes
          WHERE submission_id=${id}::uuid AND user_id=${actorId}::uuid`;
      }
      if (changed)
        await this.audit.write(
          {
            actorId,
            action: active ? 'CHECKIN_LIKED' : 'CHECKIN_UNLIKED',
            targetType: 'CheckinSubmission',
            targetId: id,
            requestId,
          },
          tx,
        );
      if (changed)
        await this.inbox.like(tx, {
          userId: row.userId,
          actorId,
          submissionId: id,
          timezone: activity.timezone,
        });
      const count = await tx.$queryRaw<Array<{ count: number }>>`
        SELECT count(*)::int AS count FROM checkin_likes WHERE submission_id=${id}::uuid`;
      return { liked: active, likeCount: count[0].count };
    });
  }

  async create(
    id: string,
    actorId: string,
    kind: Kind,
    value: string,
    key: string,
    requestId: string,
    parentId?: string,
    fileIds?: string[],
    batchId?: string,
    retryDraft?: { id: string; updatedAt: Date; expiresAt: Date },
  ) {
    if (!keyPattern.test(key)) throw invalid('Idempotency-Key 无效');
    const ids = this.normalizeFileIds(fileIds);
    const content = this.normalizeContent(value, ids.length);
    if (ids.length && !batchId) throw invalid('附件须指定 batchId');
    if (parentId && ids.length) throw invalid('回复暂不支持附件');
    await this.db.$transaction(async (tx) => {
      const { moderator, activity } = await this.permission(tx, id, actorId);
      if (kind === 'review' && !moderator) throw hidden();
      if (kind === 'review' && parentId) throw invalid('点评不可回复');
      if (kind === 'comment' && !activity.interactionEnabled)
        throw new AppException(ErrorCode.FORBIDDEN, '圈主已关闭互动', HttpStatus.FORBIDDEN);
      if (parentId) {
        const parent = await tx.checkinComment.findFirst({
          where: { id: parentId, submissionId: id, deletedAt: null },
          select: { id: true },
        });
        if (!parent) throw hidden();
      }
    });
    if (content) {
      try {
        await this.safety.assertTextAllowed(
          actorId,
          2,
          content,
          retryDraft
            ? undefined
            : {
                kind: 'INTERACTION',
                targetId: id,
                requestKey: key,
                snapshot: {
                  kind,
                  content,
                  parentId: parentId ?? null,
                  fileIds: ids,
                  batchId: batchId ?? null,
                },
              },
        );
      } catch (error) {
        if (!retryDraft || !(error instanceof AppException)) throw error;
        const response = error.getResponse() as { message?: string };
        const available = retryDraft.expiresAt > new Date();
        throw new AppException(error.code, response.message ?? '内容审核失败', error.getStatus(), {
          draftId: available ? retryDraft.id : null,
          draftSaved: available,
        });
      }
    }
    return this.db.$transaction(async (tx) => {
      const { moderator, activity, row } = await this.permission(tx, id, actorId);
      if (kind === 'review' && !moderator) throw hidden();
      if (kind === 'review' && parentId) throw invalid('点评不可回复');
      let rootId: string | null = null;
      let replyAuthorId: string | null = null;
      if (parentId) {
        const [parent] = await tx.$queryRaw<
          Array<{ id: string; rootId: string | null; authorId: string }>
        >`
          SELECT c.id,c.root_id AS "rootId",c.author_id AS "authorId" FROM checkin_comments c
          WHERE c.id=${parentId}::uuid AND c.submission_id=${id}::uuid AND c.deleted_at IS NULL`;
        if (!parent) throw hidden();
        replyAuthorId = parent.authorId;
        rootId = parent.rootId ?? parent.id;
        const [root] = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM checkin_comments WHERE id=${rootId}::uuid AND submission_id=${id}::uuid AND deleted_at IS NULL`;
        if (!root) throw hidden();
      }
      // Serialize an actor's request keys across concurrent comment and review calls.
      await tx.$queryRaw`SELECT id FROM users WHERE id=${actorId}::uuid FOR UPDATE`;
      const table =
        kind === 'review' ? Prisma.raw('checkin_reviews') : Prisma.raw('checkin_comments');
      const previous = await tx.$queryRaw<Item[]>`
        SELECT id, author_id AS "authorId", content, created_at AS "createdAt", deleted_at AS "deletedAt"
        FROM ${table} WHERE author_id=${actorId}::uuid AND request_key=${key}`;
      if (previous.length) {
        if (retryDraft) throw conflict();
        const previousFiles = await this.loadFiles(tx, kind, [previous[0].id], actorId);
        const previousIds = (previousFiles.get(previous[0].id) ?? []).map((file) => file.id);
        if (
          (kind === 'comment' &&
            (
              await tx.checkinComment.findUnique({
                where: { id: previous[0].id },
                select: { rootId: true },
              })
            )?.rootId !== rootId) ||
          previous[0].content !== content ||
          previous[0].deletedAt ||
          previousIds.join() !== ids.join() ||
          !(await this.belongsTo(tx, table, previous[0].id, id))
        )
          throw conflict();
        return { ...previous[0], files: previousFiles.get(previous[0].id) ?? [] };
      }
      if (retryDraft) {
        const consumed = await tx.$executeRaw`
          DELETE FROM content_safety_drafts
          WHERE id=${retryDraft.id}::uuid AND user_id=${actorId}::uuid AND kind='INTERACTION'
            AND target_id=${id}::uuid AND updated_at=${retryDraft.updatedAt}
            AND expires_at>CURRENT_TIMESTAMP`;
        if (consumed !== 1)
          throw new AppException(ErrorCode.CONFLICT, '修改稿已变化或过期', HttpStatus.CONFLICT);
      }
      if (kind === 'comment' && !activity.interactionEnabled)
        throw new AppException(ErrorCode.FORBIDDEN, '圈主已关闭互动', HttpStatus.FORBIDDEN);
      if (ids.length) {
        await this.files.assertBindable(tx, ids, activity.id, actorId, batchId!);
      }
      const created =
        kind === 'comment'
          ? await tx.$queryRaw<Item[]>`
          INSERT INTO checkin_comments (id,submission_id,author_id,request_key,content,parent_id,root_id)
          VALUES (gen_random_uuid(),${id}::uuid,${actorId}::uuid,${key},${content},${rootId}::uuid,${rootId}::uuid)
          RETURNING id,author_id AS "authorId",content,created_at AS "createdAt",deleted_at AS "deletedAt",parent_id AS "parentId",root_id AS "rootId"`
          : await tx.$queryRaw<Item[]>`
          INSERT INTO checkin_reviews (id,submission_id,author_id,request_key,content)
          VALUES (gen_random_uuid(),${id}::uuid,${actorId}::uuid,${key},${content})
          RETURNING id,author_id AS "authorId",content,created_at AS "createdAt",deleted_at AS "deletedAt"`;
      if (ids.length) await this.bindFiles(tx, kind, created[0].id, ids);
      await this.audit.write(
        {
          actorId,
          action: kind === 'review' ? 'CHECKIN_REVIEW_CREATED' : 'CHECKIN_COMMENT_CREATED',
          targetType: kind === 'review' ? 'CheckinReview' : 'CheckinComment',
          targetId: created[0].id,
          requestId,
        },
        tx,
      );
      await this.inbox.event(tx, {
        userId: kind === 'review' ? row.userId : (replyAuthorId ?? row.userId),
        kind: kind === 'review' ? 'REVIEW' : replyAuthorId ? 'REPLY' : 'COMMENT',
        sourceId: created[0].id,
        actorId,
        submissionId: id,
        targetId: created[0].id,
      });
      const files = await this.loadFiles(tx, kind, [created[0].id], actorId);
      return { ...created[0], files: files.get(created[0].id) ?? [] };
    });
  }

  private async bindFiles(
    tx: Prisma.TransactionClient,
    kind: Kind,
    itemId: string,
    fileIds: string[],
  ) {
    const updated = await tx.file.updateMany({
      where: { id: { in: fileIds }, status: FileStatus.UPLOADED },
      data: { status: FileStatus.BOUND },
    });
    if (updated.count !== fileIds.length) throw conflict();
    if (kind === 'review') {
      await tx.checkinReviewFile.createMany({
        data: fileIds.map((fileId, position) => ({ reviewId: itemId, fileId, position })),
      });
      return;
    }
    await tx.checkinCommentFile.createMany({
      data: fileIds.map((fileId, position) => ({ commentId: itemId, fileId, position })),
    });
  }

  private async loadFiles(
    tx: Prisma.TransactionClient,
    kind: Kind,
    itemIds: string[],
    viewerId: string,
  ) {
    const map = new Map<string, InteractionFile[]>();
    if (itemIds.length === 0) return map;
    const live = this.config?.get('WECHAT_CONTENT_SAFETY_MODE', { infer: true }) === 'live';
    const reviewPassed = live
      ? Prisma.sql`EXISTS (SELECT 1 FROM wechat_media_reviews r WHERE r.file_id = f.id
          AND r.state = 'PASSED' AND r.object_key = f.object_key
          AND r.etag IS NOT DISTINCT FROM f.etag)`
      : Prisma.sql`false`;
    type FileRow = InteractionFile & {
      itemId: string;
      ownerId: string;
      auditStatus: string;
      wechatPassed: boolean;
      deletedAt: Date | null;
      filenameWechatPassedAt: Date | null;
    };
    const rows =
      kind === 'review'
        ? await tx.$queryRaw<FileRow[]>`
        SELECT b.review_id AS "itemId", f.id, f.original_name AS "originalName", f.mime_type AS "mimeType",
          f.size_bytes::int AS "sizeBytes", f.category::text, f.status::text,
          f.owner_id AS "ownerId", f.audit_status::text AS "auditStatus", ${reviewPassed} AS "wechatPassed",
          f.deleted_at AS "deletedAt", f.filename_wechat_passed_at AS "filenameWechatPassedAt",
          f.video_duration_ms AS "videoDurationMs", f.audio_duration_ms AS "audioDurationMs",
          v.cover_status::text AS "coverStatus"
        FROM checkin_review_files b
        JOIN files f ON f.id = b.file_id
        LEFT JOIN video_processing_jobs v ON v.file_id = f.id
        WHERE b.review_id IN (${Prisma.join(itemIds.map((id) => Prisma.sql`${id}::uuid`))}) AND f.deleted_at IS NULL
        ORDER BY b.review_id, b.position, b.file_id`
        : await tx.$queryRaw<FileRow[]>`
        SELECT b.comment_id AS "itemId", f.id, f.original_name AS "originalName", f.mime_type AS "mimeType",
          f.size_bytes::int AS "sizeBytes", f.category::text, f.status::text,
          f.owner_id AS "ownerId", f.audit_status::text AS "auditStatus", ${reviewPassed} AS "wechatPassed",
          f.deleted_at AS "deletedAt", f.filename_wechat_passed_at AS "filenameWechatPassedAt",
          f.video_duration_ms AS "videoDurationMs", f.audio_duration_ms AS "audioDurationMs",
          v.cover_status::text AS "coverStatus"
        FROM checkin_comment_files b
        JOIN files f ON f.id = b.file_id
        LEFT JOIN video_processing_jobs v ON v.file_id = f.id
        WHERE b.comment_id IN (${Prisma.join(itemIds.map((id) => Prisma.sql`${id}::uuid`))}) AND f.deleted_at IS NULL
        ORDER BY b.comment_id, b.position, b.file_id`;
    for (const row of rows) {
      if (row.deletedAt || row.status !== 'BOUND') continue;
      if (
        live &&
        row.ownerId !== viewerId &&
        (row.status !== 'BOUND' || !isLiveMediaVisibleToOthers(row))
      )
        continue;
      const list = map.get(row.itemId) ?? [];
      list.push({
        id: row.id,
        originalName: displayFilename(
          row,
          viewerId,
          this.config?.get('WECHAT_CONTENT_SAFETY_MODE', { infer: true }),
        ),
        mimeType: row.mimeType,
        sizeBytes: row.sizeBytes,
        category: row.category,
        status: row.status,
        videoDurationMs: row.videoDurationMs,
        audioDurationMs: row.audioDurationMs,
        coverStatus: row.coverStatus,
      });
      map.set(row.itemId, list);
    }
    return map;
  }

  private withFiles(items: Item[], files: Map<string, InteractionFile[]>) {
    return items.map((item) => {
      const list = item.content === '已屏蔽' ? [] : (files.get(item.id) ?? []);
      const audioFile = list.find((file) => file.category === 'AUDIO');
      return {
        ...item,
        files: list,
        audio: audioFile
          ? {
              fileId: audioFile.id,
              durationMs: Number(audioFile.audioDurationMs) || 0,
              canPlay: audioFile.status === 'BOUND',
            }
          : null,
      };
    });
  }

  private async belongsTo(
    tx: Prisma.TransactionClient,
    table: Prisma.Sql,
    itemId: string,
    submissionId: string,
  ) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM ${table} WHERE id=${itemId}::uuid AND submission_id=${submissionId}::uuid`;
    return rows.length > 0;
  }

  async remove(
    id: string,
    itemId: string,
    actorId: string,
    kind: Kind,
    reason: string | undefined,
    requestId: string,
  ) {
    const normalizedReason = reason?.trim() || null;
    if (normalizedReason && [...normalizedReason].length > 500) throw invalid('原因最多 500 字');
    return this.db.$transaction(async (tx) => {
      const { moderator } = await this.permission(tx, id, actorId);
      const table =
        kind === 'review' ? Prisma.raw('checkin_reviews') : Prisma.raw('checkin_comments');
      const rows = await tx.$queryRaw<Item[]>`
        SELECT id, author_id AS "authorId", content, created_at AS "createdAt", deleted_at AS "deletedAt"
        FROM ${table} WHERE id=${itemId}::uuid AND submission_id=${id}::uuid FOR UPDATE`;
      const item = rows[0];
      if (!item) throw hidden();
      if (kind === 'review' ? !moderator : item.authorId !== actorId && !moderator) throw hidden();
      if (!item.deletedAt) {
        await tx.$executeRaw`UPDATE ${table} SET deleted_at=now(), deleted_by=${actorId}::uuid,
          delete_reason=${normalizedReason} WHERE id=${itemId}::uuid`;
        await this.audit.write(
          {
            actorId,
            action: kind === 'review' ? 'CHECKIN_REVIEW_DELETED' : 'CHECKIN_COMMENT_DELETED',
            targetType: kind === 'review' ? 'CheckinReview' : 'CheckinComment',
            targetId: itemId,
            requestId,
            metadata: { submissionId: id, reason: normalizedReason ?? '' },
          },
          tx,
        );
      }
      return { id: itemId, deleted: true };
    });
  }

  async listComments(id: string, actorId: string, page: number, pageSize: number) {
    if (
      !Number.isInteger(page) ||
      page < 1 ||
      !Number.isInteger(pageSize) ||
      pageSize < 1 ||
      pageSize > 100
    )
      throw invalid('分页参数无效');
    return this.db.$transaction(async (tx) => {
      await this.permission(tx, id, actorId);
      const [count] = await tx.$queryRaw<Array<{ count: number }>>`
        SELECT count(*)::int AS count FROM checkin_comments c WHERE c.submission_id=${id}::uuid AND c.deleted_at IS NULL
        AND (c.root_id IS NULL OR EXISTS (SELECT 1 FROM checkin_comments r WHERE r.id=c.root_id AND r.deleted_at IS NULL))`;
      const items = await tx.$queryRaw<Item[]>`
        SELECT c.id,c.author_id AS "authorId",
          CASE WHEN EXISTS (SELECT 1 FROM content_reports h WHERE h.status='RESOLVED' AND h.action='HIDE'
            AND ((h.target_type='CHECKIN_COMMENT' AND h.target_id=c.id)
              OR (h.target_type='CHECKIN_COMMENT' AND h.target_id=c.root_id)))
          THEN '已屏蔽' ELSE c.content END AS content,c.created_at AS "createdAt",c.deleted_at AS "deletedAt",
          c.parent_id AS "parentId",c.root_id AS "rootId"
        FROM checkin_comments c WHERE c.submission_id=${id}::uuid AND c.deleted_at IS NULL
          AND (c.root_id IS NULL OR EXISTS (SELECT 1 FROM checkin_comments r WHERE r.id=c.root_id AND r.deleted_at IS NULL))
        ORDER BY c.created_at DESC,c.id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
      const files = await this.loadFiles(
        tx,
        'comment',
        items.map((item) => item.id),
        actorId,
      );
      return { items: this.withFiles(items, files), total: count.count, page, pageSize };
    });
  }

  async listReviews(id: string, actorId: string, page: number, pageSize: number) {
    if (
      !Number.isInteger(page) ||
      page < 1 ||
      !Number.isInteger(pageSize) ||
      pageSize < 1 ||
      pageSize > 100
    )
      throw invalid('分页参数无效');
    return this.db.$transaction(async (tx) => {
      await this.permission(tx, id, actorId);
      const [count] = await tx.$queryRaw<Array<{ count: number }>>`
        SELECT count(*)::int AS count FROM checkin_reviews r
        WHERE r.submission_id=${id}::uuid AND r.deleted_at IS NULL`;
      const items = await tx.$queryRaw<Item[]>`
        SELECT r.id, r.author_id AS "authorId",
          CASE WHEN EXISTS (SELECT 1 FROM content_reports h WHERE h.status='RESOLVED' AND h.action='HIDE'
            AND h.target_type='CHECKIN_REVIEW' AND h.target_id=r.id)
          THEN '已屏蔽' ELSE r.content END AS content,r.created_at AS "createdAt",r.deleted_at AS "deletedAt",
          NULL::uuid AS "parentId", NULL::uuid AS "rootId"
        FROM checkin_reviews r WHERE submission_id=${id}::uuid AND deleted_at IS NULL
        ORDER BY r.created_at DESC,r.id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
      const files = await this.loadFiles(
        tx,
        'review',
        items.map((item) => item.id),
        actorId,
      );
      return { items: this.withFiles(items, files), total: count.count, page, pageSize };
    });
  }

  async detail(id: string, actorId: string) {
    return this.db.$transaction(async (tx) => {
      await this.permission(tx, id, actorId);
      const counts = await tx.$queryRaw<
        Array<{ likeCount: number; commentCount: number; likedByMe: boolean }>
      >`
        SELECT (SELECT count(*)::int FROM checkin_likes WHERE submission_id=${id}::uuid) AS "likeCount",
          (SELECT count(*)::int FROM checkin_comments c WHERE c.submission_id=${id}::uuid AND c.deleted_at IS NULL
            AND (c.root_id IS NULL OR EXISTS (SELECT 1 FROM checkin_comments r WHERE r.id=c.root_id AND r.deleted_at IS NULL))) AS "commentCount",
          EXISTS(SELECT 1 FROM checkin_likes WHERE submission_id=${id}::uuid AND user_id=${actorId}::uuid) AS "likedByMe"`;
      const comments = await tx.$queryRaw<Item[]>`
        SELECT c.id,c.author_id AS "authorId",
          CASE WHEN EXISTS (SELECT 1 FROM content_reports h WHERE h.status='RESOLVED' AND h.action='HIDE'
            AND ((h.target_type='CHECKIN_COMMENT' AND h.target_id=c.id)
              OR (h.target_type='CHECKIN_COMMENT' AND h.target_id=c.root_id)))
          THEN '已屏蔽' ELSE c.content END AS content,c.created_at AS "createdAt",c.deleted_at AS "deletedAt",
          c.parent_id AS "parentId",c.root_id AS "rootId"
        FROM checkin_comments c WHERE c.submission_id=${id}::uuid AND c.deleted_at IS NULL
          AND (c.root_id IS NULL OR EXISTS (SELECT 1 FROM checkin_comments r WHERE r.id=c.root_id AND r.deleted_at IS NULL))
        ORDER BY c.created_at DESC,c.id DESC LIMIT 100`;
      const reviews = await tx.$queryRaw<Item[]>`
        SELECT r.id, r.author_id AS "authorId",
          CASE WHEN EXISTS (SELECT 1 FROM content_reports h WHERE h.status='RESOLVED' AND h.action='HIDE'
            AND h.target_type='CHECKIN_REVIEW' AND h.target_id=r.id)
          THEN '已屏蔽' ELSE r.content END AS content,r.created_at AS "createdAt",r.deleted_at AS "deletedAt"
        FROM checkin_reviews r WHERE submission_id=${id}::uuid AND deleted_at IS NULL ORDER BY r.created_at DESC,r.id DESC`;
      const [commentFiles, reviewFiles] = await Promise.all([
        this.loadFiles(
          tx,
          'comment',
          comments.map((item) => item.id),
          actorId,
        ),
        this.loadFiles(
          tx,
          'review',
          reviews.map((item) => item.id),
          actorId,
        ),
      ]);
      return {
        ...counts[0],
        comments: this.withFiles(comments, commentFiles),
        reviews: this.withFiles(reviews, reviewFiles),
      };
    });
  }
}
