/** Read-only M8-SAFE-02 inventory. Emits aggregate counts only. */
'use strict';

require('dotenv').config();
const { PrismaClient } = require('@prisma/client');

async function main() {
  const db = new PrismaClient();
  try {
    const rows = await db.$queryRaw`
      SELECT f.category::text AS category,
        count(*)::bigint AS total,
        count(*) FILTER (WHERE f.audit_status = 'PASSED'::"FileAuditStatus")::bigint AS "filePassed",
        count(*) FILTER (WHERE f.audit_status = 'PASSED'::"FileAuditStatus"
          AND r.file_id IS NULL)::bigint AS "passedWithoutReview",
        count(*) FILTER (WHERE f.audit_status = 'PASSED'::"FileAuditStatus"
          AND r.file_id IS NOT NULL
          AND NOT (r.state = 'PASSED' AND r.object_key = f.object_key
            AND r.etag IS NOT DISTINCT FROM f.etag))::bigint AS "passedWithoutCurrentReview",
        count(*) FILTER (WHERE f.audit_status = 'PASSED'::"FileAuditStatus"
          AND r.state = 'PASSED' AND r.object_key = f.object_key
          AND r.etag IS NOT DISTINCT FROM f.etag)::bigint AS "passedWithCurrentReview",
        count(*) FILTER (WHERE f.audit_status = 'PENDING'::"FileAuditStatus"
          AND r.state = 'ACCEPTED'
          AND r.accepted_at < CURRENT_TIMESTAMP - INTERVAL '30 minutes')::bigint AS "callbackOverdue",
        count(*) FILTER (WHERE f.audit_status = 'PENDING'::"FileAuditStatus"
          AND (r.file_id IS NULL OR r.state IN ('PENDING', 'REQUESTING', 'FAILED')))::bigint AS "pendingNotAccepted",
        count(*) FILTER (WHERE f.audit_status = 'PENDING'::"FileAuditStatus"
          AND r.state = 'REVIEW')::bigint AS "pendingHumanReview"
      FROM files f LEFT JOIN wechat_media_reviews r ON r.file_id = f.id
      WHERE f.deleted_at IS NULL AND f.status IN ('UPLOADED'::"FileStatus", 'BOUND'::"FileStatus")
      GROUP BY f.category ORDER BY f.category
    `;
    const bindingRows = await db.$queryRaw`
      WITH bindings AS (
        SELECT 'USER_AVATAR' AS kind, f.id AS file_id FROM users u
          JOIN files f ON u.avatar_url = f.id::text
        UNION ALL SELECT 'GROUP_COVER', cover_file_id FROM groups WHERE cover_file_id IS NOT NULL
        UNION ALL SELECT 'ACTIVITY_COVER', cover_file_id FROM activities WHERE cover_file_id IS NOT NULL
        UNION ALL SELECT 'ACTIVITY_OVERVIEW', unnest(overview_media_file_ids) FROM activities
        UNION ALL SELECT 'SUBMISSION_VERSION', file_id FROM submission_files
        UNION ALL SELECT 'COMMENT', ccf.file_id FROM checkin_comment_files ccf
          JOIN checkin_comments cc ON cc.id = ccf.comment_id WHERE cc.deleted_at IS NULL
        UNION ALL SELECT 'REVIEW', crf.file_id FROM checkin_review_files crf
          JOIN checkin_reviews cr ON cr.id = crf.review_id WHERE cr.deleted_at IS NULL
        UNION ALL SELECT 'FEEDBACK', file_id FROM feedback_attachments
        UNION ALL SELECT 'BOOK_COVER', cover_file_id FROM books WHERE cover_file_id IS NOT NULL
        UNION ALL SELECT 'BOOK_CONTENT', content_file_id FROM books WHERE content_file_id IS NOT NULL
        UNION ALL SELECT 'TEMPLATE_COVER', cover_file_id FROM activity_templates WHERE cover_file_id IS NOT NULL
      )
      SELECT b.kind, count(*)::bigint AS "bindingCount",
        count(*) FILTER (WHERE f.deleted_at IS NULL AND
          (f.status = 'BOUND'::"FileStatus" OR
            (b.kind = 'USER_AVATAR' AND f.status = 'UPLOADED'::"FileStatus")))::bigint AS "activeBindingCount",
        count(*) FILTER (WHERE f.deleted_at IS NULL AND
          (f.status = 'BOUND'::"FileStatus" OR
            (b.kind = 'USER_AVATAR' AND f.status = 'UPLOADED'::"FileStatus"))
          AND f.audit_status = 'PASSED'::"FileAuditStatus"
          AND (r.file_id IS NULL OR r.state <> 'PASSED' OR r.object_key <> f.object_key
            OR r.etag IS DISTINCT FROM f.etag))::bigint AS "passedWithoutCurrentReview",
        count(*) FILTER (WHERE f.deleted_at IS NULL AND
          (f.status = 'BOUND'::"FileStatus" OR
            (b.kind = 'USER_AVATAR' AND f.status = 'UPLOADED'::"FileStatus"))
          AND f.audit_status = 'PENDING'::"FileAuditStatus"
          AND r.state = 'ACCEPTED'
          AND r.accepted_at < CURRENT_TIMESTAMP - INTERVAL '30 minutes')::bigint AS "callbackOverdue"
      FROM bindings b JOIN files f ON f.id = b.file_id
      LEFT JOIN wechat_media_reviews r ON r.file_id = f.id
      GROUP BY b.kind ORDER BY b.kind
    `;
    const categories = rows.map((row) =>
      Object.fromEntries(
        Object.entries(row).map(([key, value]) => [
          key,
          typeof value === 'bigint' ? Number(value) : value,
        ]),
      ),
    );
    const bindings = bindingRows.map((row) =>
      Object.fromEntries(
        Object.entries(row).map(([key, value]) => [
          key,
          typeof value === 'bigint' ? Number(value) : value,
        ]),
      ),
    );
    process.stdout.write(
      `${JSON.stringify({ checkedAt: new Date().toISOString(), categories, bindings }, null, 2)}\n`,
    );
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  const reason =
    error?.meta?.code === '42P01' ? 'MIGRATION_REQUIRED' : error?.code || error?.name || 'unknown';
  process.stderr.write(`ERROR inventory unavailable: ${reason}\n`);
  process.exitCode = 1;
});
