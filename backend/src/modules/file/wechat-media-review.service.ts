import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { ContentSafetyService } from '../content-safety/content-safety.service';
import { StorageGateway } from './storage.gateway';

type ReviewFile = {
  id: string;
  ownerId: string;
  objectKey: string;
  etag: string | null;
  mimeType: string;
  category: string;
  sizeBytes: bigint;
  auditStatus: string;
  status: string;
  deletedAt: Date | null;
  uploadedAt: Date;
};

@Injectable()
export class WechatMediaReviewService {
  private readonly logger = new Logger(WechatMediaReviewService.name);
  constructor(
    private readonly db: PrismaService,
    private readonly storage: StorageGateway,
    private readonly safety: ContentSafetyService,
    private readonly audit: AuditService,
  ) {}

  async submit(fileId: string): Promise<void> {
    const file = await this.db.file.findUnique({ where: { id: fileId } });
    if (!file || file.deletedAt || file.auditStatus !== 'PENDING') return;
    if (file.uploadedAt.getTime() <= Date.now() - 60 * 60 * 1000) return;
    // WeChat's media endpoint accepts image/audio only, up to 10 MiB. DOCUMENT/ARCHIVE/VIDEO skip this push.
    if (!['IMAGE', 'AUDIO'].includes(file.category) || file.sizeBytes > 10n * 1024n * 1024n) return;
    const attemptedAt = new Date();
    const claimed = await this.db.$executeRaw`
      INSERT INTO wechat_media_reviews (file_id, state, object_key, etag, attempted_at)
      SELECT id, 'REQUESTING', ${file.objectKey}, ${file.etag}, ${attemptedAt}
      FROM files WHERE id=${fileId}::uuid AND audit_status='PENDING'::"FileAuditStatus"
        AND uploaded_at > CURRENT_TIMESTAMP - INTERVAL '60 minutes'
      ON CONFLICT (file_id) DO UPDATE SET
        state = 'REQUESTING', trace_id = NULL, object_key = EXCLUDED.object_key,
        etag = EXCLUDED.etag, attempted_at = EXCLUDED.attempted_at
      WHERE (wechat_media_reviews.state IN ('PENDING', 'FAILED')
        OR (wechat_media_reviews.state = 'REQUESTING'
            AND wechat_media_reviews.attempted_at < CURRENT_TIMESTAMP - INTERVAL '5 minutes'))
        AND EXISTS (SELECT 1 FROM files WHERE id=${fileId}::uuid
          AND audit_status='PENDING'::"FileAuditStatus"
          AND uploaded_at > CURRENT_TIMESTAMP - INTERVAL '60 minutes')
    `;
    if (claimed !== 1) return;
    try {
      const mediaUrl = this.storage.safetyReviewUrl(file.objectKey, file.mimeType);
      const traceId = await this.safety.requestMediaReview(
        file.ownerId,
        file.category === 'AUDIO' ? 1 : 2,
        mediaUrl,
      );
      const updated = await this.db.$executeRaw`
        UPDATE wechat_media_reviews SET trace_id = ${traceId}, state = 'ACCEPTED',
          accepted_at = CURRENT_TIMESTAMP
        WHERE file_id = ${fileId}::uuid AND state = 'REQUESTING'
          AND object_key = ${file.objectKey} AND attempted_at = ${attemptedAt}
          AND EXISTS (SELECT 1 FROM files WHERE id=${fileId}::uuid
            AND uploaded_at > CURRENT_TIMESTAMP - INTERVAL '60 minutes')
      `;
      if (updated !== 1) throw new Error('review request state changed');
      this.logger.log({ event: 'wechat_media_review_accepted', fileId });
    } catch {
      await this.db.$executeRaw`
        UPDATE wechat_media_reviews SET state = 'FAILED'
        WHERE file_id = ${fileId}::uuid AND state = 'REQUESTING'
          AND object_key = ${file.objectKey} AND attempted_at = ${attemptedAt}
      `;
      // Never log the signed URL, openid or token. The file stays PENDING.
      this.logger.warn({ event: 'wechat_media_review_request_failed', fileId });
    }
  }

  async expire(fileId: string): Promise<boolean> {
    return this.db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string; ownerId: string }>>`
        SELECT f.id, f.owner_id AS "ownerId" FROM files f
        WHERE f.id=${fileId}::uuid AND f.audit_status='PENDING'::"FileAuditStatus"
          AND f.deleted_at IS NULL AND f.uploaded_at <= CURRENT_TIMESTAMP - INTERVAL '60 minutes'
        FOR UPDATE OF f
      `;
      const file = rows[0];
      if (!file) return false;
      const changed = await tx.$executeRaw`
        INSERT INTO wechat_media_reviews (file_id, state, object_key, etag, completed_at)
        SELECT id, 'TIMED_OUT', object_key, etag, CURRENT_TIMESTAMP FROM files
        WHERE id=${fileId}::uuid
        ON CONFLICT (file_id) DO UPDATE SET state='TIMED_OUT', completed_at=CURRENT_TIMESTAMP
          WHERE wechat_media_reviews.state IN ('REQUESTING', 'FAILED', 'ACCEPTED', 'PENDING')
      `;
      if (changed !== 1) return false;
      await tx.$executeRaw`
        INSERT INTO inbox_messages (id, user_id, kind, dedupe_key, target_id)
        SELECT gen_random_uuid(), ${file.ownerId}::uuid, 'FILE_REVIEW_TIMED_OUT',
          ${`FILE_REVIEW_TIMED_OUT:${fileId}`}, ${fileId}::uuid
        WHERE EXISTS (SELECT 1 FROM users WHERE id=${file.ownerId}::uuid AND status='ACTIVE'::"UserStatus")
        ON CONFLICT (dedupe_key) DO NOTHING
      `;
      await this.audit.write(
        {
          actorId: file.ownerId,
          action: 'WECHAT_MEDIA_REVIEW_RESULT',
          targetType: 'File',
          targetId: fileId,
          requestId: `wechat-timeout-${fileId}`,
          metadata: { decision: 'TIMED_OUT' },
        },
        tx,
      );
      return true;
    });
  }

  async applyResult(traceId: string, suggest: string, appid: string, configuredAppid: string) {
    if (!traceId || traceId.length > 128 || appid !== configuredAppid) return false;
    if (!['pass', 'risky', 'review'].includes(suggest)) return false;
    return this.db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<ReviewFile[]>`
        SELECT f.id, f.owner_id AS "ownerId", f.object_key AS "objectKey",
          f.etag, f.mime_type AS "mimeType", f.category::text AS category,
          f.size_bytes AS "sizeBytes", f.audit_status::text AS "auditStatus",
          f.status::text AS status, f.deleted_at AS "deletedAt", f.uploaded_at AS "uploadedAt"
        FROM wechat_media_reviews r JOIN files f ON f.id = r.file_id
        WHERE r.trace_id = ${traceId} AND r.state IN ('ACCEPTED', 'TIMED_OUT')
        FOR UPDATE OF r, f
      `;
      const file = rows[0];
      if (!file) {
        const seen = await tx.$queryRaw<Array<{ state: string }>>`
          SELECT state FROM wechat_media_reviews WHERE trace_id = ${traceId}
        `;
        return (
          seen[0]?.state === 'PASSED' ||
          seen[0]?.state === 'REJECTED' ||
          seen[0]?.state === 'REVIEW' ||
          seen[0]?.state === 'IGNORED'
        );
      }
      const review = await tx.$queryRaw<Array<{ objectKey: string; etag: string | null }>>`
        SELECT object_key AS "objectKey", etag FROM wechat_media_reviews WHERE trace_id = ${traceId}
      `;
      if (
        file.deletedAt ||
        file.uploadedAt.getTime() <= Date.now() - 24 * 60 * 60 * 1000 ||
        !['UPLOADED', 'BOUND'].includes(file.status) ||
        file.auditStatus !== 'PENDING' ||
        file.objectKey !== review[0]?.objectKey ||
        file.etag !== review[0]?.etag
      ) {
        await tx.$executeRaw`
          UPDATE wechat_media_reviews SET state = 'IGNORED', completed_at = CURRENT_TIMESTAMP
          WHERE trace_id = ${traceId} AND state IN ('ACCEPTED', 'TIMED_OUT')
        `;
        return true;
      }
      const state = suggest === 'pass' ? 'PASSED' : suggest === 'risky' ? 'REJECTED' : 'REVIEW';
      if (state !== 'REVIEW') {
        await tx.$executeRaw`
          UPDATE files SET audit_status = ${state}::"FileAuditStatus", updated_at = CURRENT_TIMESTAMP
          WHERE id = ${file.id}::uuid AND audit_status = 'PENDING'::"FileAuditStatus"
        `;
      }
      await tx.$executeRaw`
        UPDATE wechat_media_reviews SET state = ${state}, completed_at = CURRENT_TIMESTAMP
        WHERE trace_id = ${traceId} AND state IN ('ACCEPTED', 'TIMED_OUT')
      `;
      if (state === 'REJECTED' || state === 'PASSED') {
        const kind = state === 'REJECTED' ? 'FILE_REVIEW_REJECTED' : 'FILE_REVIEW_PASSED';
        await tx.$executeRaw`
          INSERT INTO inbox_messages (id, user_id, kind, dedupe_key, target_id)
          SELECT gen_random_uuid(), ${file.ownerId}::uuid, ${kind},
            ${`${kind}:${file.id}`}, ${file.id}::uuid
          WHERE EXISTS (SELECT 1 FROM users WHERE id=${file.ownerId}::uuid AND status='ACTIVE'::"UserStatus")
            AND (${state} = 'REJECTED' OR EXISTS (
              SELECT 1 FROM inbox_messages
              WHERE dedupe_key IN (${`FILE_REVIEW_DELAYED:${file.id}`}, ${`FILE_REVIEW_TIMED_OUT:${file.id}`})
            ))
          ON CONFLICT (dedupe_key) DO NOTHING
        `;
      }
      await this.audit.write(
        {
          actorId: file.ownerId,
          action: 'WECHAT_MEDIA_REVIEW_RESULT',
          targetType: 'File',
          targetId: file.id,
          requestId: `wechat-${file.id}`,
          metadata: { decision: state },
        },
        tx,
      );
      return true;
    });
  }
}
