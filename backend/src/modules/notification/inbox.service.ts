import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';

type InboxKind = 'COMMENT' | 'REPLY' | 'REVIEW' | 'REPORT_RESULT';

@Injectable()
export class InboxService {
  constructor(private readonly db: PrismaService) {}

  async event(
    tx: Prisma.TransactionClient,
    input: {
      userId: string;
      kind: InboxKind;
      sourceId: string;
      actorId: string;
      submissionId?: string;
      targetId?: string;
    },
  ) {
    if (input.userId === input.actorId) return;
    if (input.submissionId) {
      const [recipient] = await tx.$queryRaw<Array<{ allowed: boolean }>>`
        SELECT EXISTS (
          SELECT 1 FROM checkin_submissions s JOIN activities a ON a.id=s.activity_id
          LEFT JOIN activity_members am ON am.activity_id=a.id AND am.user_id=${input.userId}::uuid
          LEFT JOIN groups g ON g.id=a.group_id
          LEFT JOIN group_members gm ON gm.group_id=g.id AND gm.user_id=${input.userId}::uuid
          WHERE s.id=${input.submissionId}::uuid AND s.status='VALID'
            AND ((a.group_id IS NULL AND am.status='ACTIVE')
              OR (a.group_id IS NOT NULL AND g.status='ACTIVE' AND gm.status='ACTIVE'))
        ) AS allowed`;
      if (!recipient.allowed) return;
    }
    const key = `${input.kind}:${input.sourceId}:${input.userId}`;
    await tx.$executeRaw`
      INSERT INTO inbox_messages (id,user_id,kind,dedupe_key,actor_id,submission_id,target_id)
      VALUES (gen_random_uuid(),${input.userId}::uuid,${input.kind},${key},${input.actorId}::uuid,
        ${input.submissionId ?? null}::uuid,${input.targetId ?? null}::uuid)
      ON CONFLICT (dedupe_key) DO NOTHING`;
  }

  async like(
    tx: Prisma.TransactionClient,
    input: {
      userId: string;
      actorId: string;
      submissionId: string;
      timezone: string;
    },
  ) {
    if (input.userId === input.actorId) return;
    const [bucket] = await tx.$queryRaw<Array<{ day: Date; count: number; actorId: string | null }>>`
      SELECT (now() AT TIME ZONE ${input.timezone})::date AS day,
        (SELECT count(*)::int FROM checkin_likes l WHERE l.submission_id=${input.submissionId}::uuid
          AND (l.created_at AT TIME ZONE ${input.timezone})::date=(now() AT TIME ZONE ${input.timezone})::date) AS count,
        (SELECT l.user_id FROM checkin_likes l WHERE l.submission_id=${input.submissionId}::uuid
          AND (l.created_at AT TIME ZONE ${input.timezone})::date=(now() AT TIME ZONE ${input.timezone})::date
          ORDER BY l.created_at DESC LIMIT 1) AS "actorId"`;
    const day = bucket.day.toISOString().slice(0, 10);
    const key = `LIKE_SUMMARY:${input.submissionId}:${day}:${input.userId}`;
    await tx.$executeRaw`
      INSERT INTO inbox_messages (id,user_id,kind,dedupe_key,actor_id,submission_id,bucket_date,item_count)
      VALUES (gen_random_uuid(),${input.userId}::uuid,'LIKE_SUMMARY',${key},${bucket.actorId}::uuid,${input.submissionId}::uuid,${day}::date,${bucket.count})
      ON CONFLICT (dedupe_key) DO UPDATE SET item_count=EXCLUDED.item_count,
        actor_id=EXCLUDED.actor_id,updated_at=now()`;
  }

  async list(userId: string, page: number, pageSize: number) {
    if (
      !Number.isInteger(page) ||
      page < 1 ||
      !Number.isInteger(pageSize) ||
      pageSize < 1 ||
      pageSize > 100
    )
      throw new AppException(ErrorCode.VALIDATION_FAILED, '分页参数无效', HttpStatus.BAD_REQUEST);
    const [rows, total, unread] = await Promise.all([
      this.db.$queryRaw<
        Array<{
          id: string;
          kind: string;
          groupName: string | null;
          activityTitle: string | null;
          groupAccessible: boolean;
          actorId: string | null;
          actorName: string | null;
          submissionId: string | null;
          targetId: string | null;
          itemCount: number;
          bucketDate: Date | null;
          readAt: Date | null;
          createdAt: Date;
          canOpen: boolean;
          fileAccessible: boolean;
          fileCategory: string | null;
          fileAuditStatus: string | null;
          fileUploadedAt: Date | null;
          draftAccessible: boolean;
          draftKind: string | null;
          draftDecision: string | null;
          draftExpiresAt: Date | null;
        }>
      >`
        SELECT m.id,m.kind,m.actor_id AS "actorId",actor.nickname AS "actorName",m.submission_id AS "submissionId",
          m.target_id AS "targetId",m.item_count AS "itemCount",m.bucket_date AS "bucketDate",
          m.read_at AS "readAt",m.created_at AS "createdAt",
          CASE WHEN m.kind<>'GROUP_ACTIVITY' OR nm.id IS NOT NULL THEN ng.name END AS "groupName",
          CASE WHEN nm.id IS NOT NULL THEN na.title END AS "activityTitle",
          (nm.id IS NOT NULL) AS "groupAccessible",
          (m.kind IN ('FILE_REVIEW_REJECTED','FILE_REVIEW_DELAYED','FILE_REVIEW_PASSED','FILE_REVIEW_TIMED_OUT')
            AND f.id IS NOT NULL AND f.owner_id=${userId}::uuid AND f.deleted_at IS NULL) AS "fileAccessible",
          f.category::text AS "fileCategory",f.audit_status::text AS "fileAuditStatus",
          f.uploaded_at AS "fileUploadedAt",
          (d.id IS NOT NULL) AS "draftAccessible",
          d.kind AS "draftKind",d.decision AS "draftDecision",d.expires_at AS "draftExpiresAt",
          EXISTS (
            SELECT 1 FROM checkin_submissions s JOIN activities a ON a.id=s.activity_id
            LEFT JOIN activity_rules ar ON ar.activity_id=a.id
            LEFT JOIN activity_members am ON am.activity_id=a.id AND am.user_id=${userId}::uuid
            LEFT JOIN groups g ON g.id=a.group_id
            LEFT JOIN group_members gm ON gm.group_id=g.id AND gm.user_id=${userId}::uuid
            WHERE s.id=m.submission_id AND s.status='VALID'
              AND ((a.group_id IS NULL AND am.status='ACTIVE') OR (a.group_id IS NOT NULL AND g.status='ACTIVE' AND gm.status='ACTIVE'))
              AND (s.user_id=${userId}::uuid OR a.owner_id=${userId}::uuid OR gm.role IN ('OWNER','ADMIN') OR ar.allow_view_others=true)
              AND NOT EXISTS (SELECT 1 FROM content_reports h WHERE h.target_type='CHECKIN_SUBMISSION'
                AND h.target_id=s.id AND h.status='RESOLVED' AND h.action IN ('HIDE','DELETE_SOFT'))
          ) AS "canOpen"
        FROM inbox_messages m
        LEFT JOIN activities na ON m.kind='GROUP_ACTIVITY' AND na.id=m.target_id
          AND na.status='PUBLISHED' AND na.open_to_members
        LEFT JOIN groups ng ON left(m.kind,6)='GROUP_' AND ng.status='ACTIVE'
          AND ng.id=CASE WHEN m.kind='GROUP_ACTIVITY' THEN na.group_id ELSE m.target_id END
        LEFT JOIN group_members nm ON nm.group_id=ng.id AND nm.user_id=m.user_id AND nm.status='ACTIVE'
        LEFT JOIN checkin_submissions like_submission ON m.kind='LIKE_SUMMARY' AND like_submission.id=m.submission_id
        LEFT JOIN activities like_activity ON like_activity.id=like_submission.activity_id
        LEFT JOIN LATERAL (
          SELECT l.user_id FROM checkin_likes l
          WHERE m.kind='LIKE_SUMMARY' AND m.actor_id IS NULL AND l.submission_id=m.submission_id
            AND (l.created_at AT TIME ZONE like_activity.timezone)::date=m.bucket_date
          ORDER BY l.created_at DESC LIMIT 1
        ) latest_like ON true
        LEFT JOIN users actor ON actor.id=COALESCE(m.actor_id,latest_like.user_id)
        LEFT JOIN files f ON m.kind IN ('FILE_REVIEW_REJECTED','FILE_REVIEW_DELAYED','FILE_REVIEW_PASSED','FILE_REVIEW_TIMED_OUT')
          AND f.id=m.target_id AND f.owner_id=${userId}::uuid AND f.deleted_at IS NULL
        LEFT JOIN content_safety_drafts d ON m.kind IN (
          'CONTENT_DRAFT_NEEDS_EDIT','CONTENT_EDIT_NEEDS_EDIT','CONTENT_SUBMISSION_NEEDS_EDIT',
          'CONTENT_ACTION_NEEDS_EDIT','CONTENT_INTERACTION_NEEDS_EDIT','CONTENT_UPLOAD_NEEDS_EDIT')
          AND d.id=m.target_id AND d.user_id=${userId}::uuid AND d.expires_at>CURRENT_TIMESTAMP
        WHERE m.user_id=${userId}::uuid AND m.item_count>0
        ORDER BY m.updated_at DESC,m.id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      this.db.$queryRaw<
        Array<{ count: number }>
      >`SELECT count(*)::int AS count FROM inbox_messages WHERE user_id=${userId}::uuid AND item_count>0`,
      this.db.$queryRaw<
        Array<{ count: number }>
      >`SELECT count(*)::int AS count FROM inbox_messages WHERE user_id=${userId}::uuid AND item_count>0 AND read_at IS NULL`,
    ]);
    return {
      items: rows.map((row) => ({
        ...row,
        submissionId: row.canOpen ? row.submissionId : null,
        canOpen: row.canOpen || !!row.groupAccessible,
        targetId: row.canOpen || row.groupAccessible || row.fileAccessible || row.draftAccessible ? row.targetId : null,
        fileCategory: row.fileAccessible ? row.fileCategory : null,
        fileAuditStatus: row.fileAccessible ? row.fileAuditStatus : null,
        fileUploadedAt: row.fileAccessible ? row.fileUploadedAt : null,
        draftKind: row.draftAccessible ? row.draftKind : null,
        draftDecision: row.draftAccessible ? row.draftDecision : null,
        draftExpiresAt: row.draftAccessible ? row.draftExpiresAt : null,
      })),
      total: total[0].count,
      unreadCount: unread[0].count,
      page,
      pageSize,
    };
  }

  async read(userId: string, id: string) {
    const rows = await this.db.$queryRaw<Array<{ id: string; readAt: Date }>>`
      UPDATE inbox_messages SET read_at=coalesce(read_at,now()),updated_at=now()
      WHERE id=${id}::uuid AND user_id=${userId}::uuid
      RETURNING id,read_at AS "readAt"`;
    if (!rows[0])
      throw new AppException(ErrorCode.RESOURCE_NOT_FOUND, '消息不存在', HttpStatus.NOT_FOUND);
    return rows[0];
  }

  async readAll(userId: string) {
    const count = await this.db.$executeRaw`
      UPDATE inbox_messages SET read_at=now()
      WHERE user_id=${userId}::uuid AND read_at IS NULL AND item_count>0`;
    return { updatedCount: count };
  }

  async delete(userId: string, id: string) {
    const rows = await this.db.$queryRaw<Array<{ id: string }>>`
      DELETE FROM inbox_messages WHERE id=${id}::uuid AND user_id=${userId}::uuid
      RETURNING id`;
    if (!rows[0])
      throw new AppException(ErrorCode.RESOURCE_NOT_FOUND, '消息不存在', HttpStatus.NOT_FOUND);
    return rows[0];
  }
}
