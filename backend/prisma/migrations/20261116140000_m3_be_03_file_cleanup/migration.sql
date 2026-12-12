ALTER TYPE "FileStatus" ADD VALUE 'DELETING' BEFORE 'DELETED';
CREATE TYPE "FileDeletionStatus" AS ENUM ('PENDING', 'RUNNING', 'FAILED', 'DEAD_LETTER', 'COMPLETED');
CREATE TYPE "FileDeletionReason" AS ENUM ('EXPIRED_PENDING', 'UNBOUND_24H', 'CANCELED', 'COMPLIANCE');

CREATE TABLE "file_deletion_jobs" (
  "id" UUID NOT NULL,
  "upload_session_id" UUID NOT NULL,
  "file_id" UUID,
  "reason" "FileDeletionReason" NOT NULL,
  "status" "FileDeletionStatus" NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lease_until" TIMESTAMPTZ(3),
  "last_error_code" VARCHAR(64),
  "request_id" VARCHAR(80) NOT NULL,
  "requested_by_admin_id" UUID,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  "completed_at" TIMESTAMPTZ(3),
  CONSTRAINT "file_deletion_jobs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "file_deletion_jobs_attempts_check" CHECK ("attempts" >= 0)
);
CREATE UNIQUE INDEX "file_deletion_jobs_upload_session_id_key" ON "file_deletion_jobs"("upload_session_id");
CREATE UNIQUE INDEX "file_deletion_jobs_file_id_key" ON "file_deletion_jobs"("file_id");
CREATE INDEX "file_deletion_jobs_status_next_attempt_at_idx" ON "file_deletion_jobs"("status", "next_attempt_at");
CREATE INDEX "file_deletion_jobs_status_lease_until_idx" ON "file_deletion_jobs"("status", "lease_until");
ALTER TABLE "file_deletion_jobs" ADD CONSTRAINT "file_deletion_jobs_upload_session_id_fkey" FOREIGN KEY ("upload_session_id") REFERENCES "upload_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "file_deletion_jobs" ADD CONSTRAINT "file_deletion_jobs_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
