ALTER TABLE "books"
  ADD COLUMN "reviewed_by_user_id" uuid;

ALTER TABLE "books"
  ADD CONSTRAINT "books_reviewed_by_user_id_fkey"
  FOREIGN KEY ("reviewed_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "books_reviewed_by_user_id_idx" ON "books"("reviewed_by_user_id");

ALTER TABLE "file_deletion_jobs"
  ADD COLUMN "requested_by_user_id" uuid;

ALTER TABLE "file_deletion_jobs"
  ADD CONSTRAINT "file_deletion_jobs_requested_by_user_id_fkey"
  FOREIGN KEY ("requested_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
