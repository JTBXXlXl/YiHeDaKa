ALTER TABLE "file_deletion_jobs" DROP CONSTRAINT IF EXISTS "file_deletion_jobs_requested_by_user_id_fkey";
ALTER TABLE "file_deletion_jobs" DROP COLUMN IF EXISTS "requested_by_user_id";

DROP INDEX IF EXISTS "books_reviewed_by_user_id_idx";
ALTER TABLE "books" DROP CONSTRAINT IF EXISTS "books_reviewed_by_user_id_fkey";
ALTER TABLE "books" DROP COLUMN IF EXISTS "reviewed_by_user_id";
