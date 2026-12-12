/** Read-only M8-SAFE-02 verification. Prints no openid, signed URL, token or object key. */
'use strict';

require('dotenv').config();
const { Prisma, PrismaClient } = require('@prisma/client');

const ids = process.argv.slice(2);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
if (ids.length > 100 || ids.some((id) => !UUID.test(id))) {
  process.stderr.write('ERROR invalid fileId; expected UUID\n');
  process.exit(2);
}

async function main() {
  const db = new PrismaClient();
  try {
    const filter = ids.length
      ? Prisma.sql`WHERE f.id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})`
      : Prisma.sql`WHERE r.file_id IS NOT NULL`;
    const rows = await db.$queryRaw`
      SELECT f.id::text AS "fileId", f.category::text AS category,
        f.audit_status::text AS "auditStatus", f.status::text AS "fileStatus",
        f.deleted_at IS NOT NULL AS deleted,
        r.state, r.trace_id IS NOT NULL AS "hasTraceId",
        r.attempted_at AS "attemptedAt", r.accepted_at AS "acceptedAt",
        r.completed_at AS "completedAt"
      FROM files f LEFT JOIN wechat_media_reviews r ON r.file_id = f.id
      ${filter}
      ORDER BY f.uploaded_at DESC, f.id DESC LIMIT 100
    `;
    const found = new Set(rows.map((row) => row.fileId));
    const missing = ids.filter((id) => !found.has(id));
    const violations = [];
    for (const row of rows) {
      if (ids.length && !row.state)
        violations.push({ fileId: row.fileId, issue: 'missing_review_record' });
      if (['ACCEPTED', 'PASSED', 'REJECTED', 'REVIEW'].includes(row.state) && !row.hasTraceId)
        violations.push({ fileId: row.fileId, issue: 'missing_trace_id' });
      if (row.state === 'PASSED' && row.auditStatus !== 'PASSED')
        violations.push({ fileId: row.fileId, issue: 'passed_result_file_not_passed' });
      if (row.state === 'REJECTED' && row.auditStatus !== 'REJECTED')
        violations.push({ fileId: row.fileId, issue: 'rejected_result_file_not_rejected' });
      if (row.state && !['PASSED', 'REJECTED'].includes(row.state) && row.auditStatus === 'PASSED')
        violations.push({ fileId: row.fileId, issue: 'file_passed_without_wechat_pass' });
      if (
        row.state === 'ACCEPTED' &&
        row.acceptedAt &&
        Date.now() - row.acceptedAt.getTime() > 30 * 60_000
      )
        violations.push({ fileId: row.fileId, issue: 'callback_overdue' });
    }
    const output = {
      checkedAt: new Date().toISOString(),
      requestedFileCount: ids.length,
      foundFileCount: rows.length,
      missing,
      rows: rows.map((row) => ({
        fileId: row.fileId,
        category: row.category,
        fileStatus: row.fileStatus,
        auditStatus: row.auditStatus,
        reviewState: row.state,
        hasTraceId: row.hasTraceId,
        deleted: row.deleted,
        attemptedAt: row.attemptedAt,
        acceptedAt: row.acceptedAt,
        completedAt: row.completedAt,
      })),
      violations,
    };
    process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
    if (rows.length === 0 || missing.length || violations.length) process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  const reason =
    error?.meta?.code === '42P01' ? 'MIGRATION_REQUIRED' : error?.code || error?.name || 'unknown';
  process.stderr.write(`ERROR verification unavailable: ${reason}\n`);
  process.exitCode = 1;
});
