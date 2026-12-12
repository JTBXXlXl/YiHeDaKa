CREATE TYPE "FileStatus" AS ENUM ('UPLOADED', 'BOUND', 'BLOCKED', 'DELETED');
CREATE TYPE "FileAuditStatus" AS ENUM ('PENDING', 'PASSED', 'REJECTED');

CREATE TABLE "files" (
  "id" UUID NOT NULL,
  "upload_session_id" UUID NOT NULL,
  "owner_id" UUID NOT NULL,
  "activity_id" UUID NOT NULL,
  "bucket" VARCHAR(128) NOT NULL,
  "object_key" VARCHAR(255) NOT NULL,
  "original_name" VARCHAR(255) NOT NULL,
  "mime_type" VARCHAR(128) NOT NULL,
  "size_bytes" BIGINT NOT NULL,
  "etag" VARCHAR(128),
  "category" "UploadCategory" NOT NULL,
  "status" "FileStatus" NOT NULL DEFAULT 'UPLOADED',
  "audit_status" "FileAuditStatus" NOT NULL DEFAULT 'PENDING',
  "uploaded_at" TIMESTAMPTZ(3) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  "deleted_at" TIMESTAMPTZ(3),
  CONSTRAINT "files_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "files_size_bytes_check" CHECK ("size_bytes" > 0),
  CONSTRAINT "files_deleted_state_check" CHECK (("status" = 'DELETED') = ("deleted_at" IS NOT NULL))
);
CREATE UNIQUE INDEX "files_upload_session_id_key" ON "files"("upload_session_id");
CREATE UNIQUE INDEX "files_object_key_key" ON "files"("object_key");
CREATE INDEX "files_owner_id_status_created_at_idx" ON "files"("owner_id", "status", "created_at");
CREATE INDEX "files_activity_id_status_created_at_idx" ON "files"("activity_id", "status", "created_at");
ALTER TABLE "files" ADD CONSTRAINT "files_upload_session_id_fkey" FOREIGN KEY ("upload_session_id") REFERENCES "upload_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "files" ADD CONSTRAINT "files_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "files" ADD CONSTRAINT "files_activity_id_fkey" FOREIGN KEY ("activity_id") REFERENCES "activities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "files" ("id", "upload_session_id", "owner_id", "activity_id", "bucket", "object_key", "original_name", "mime_type", "size_bytes", "etag", "category", "uploaded_at", "updated_at")
SELECT gen_random_uuid(), "id", "owner_id", "activity_id", "bucket", "object_key", "original_name", "mime_type", "size_bytes", "etag", "category", "uploaded_at", CURRENT_TIMESTAMP
FROM "upload_sessions"
WHERE "status" = 'UPLOADED' AND "uploaded_at" IS NOT NULL;
