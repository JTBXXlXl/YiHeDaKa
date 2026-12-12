CREATE TYPE "UploadCategory" AS ENUM ('IMAGE', 'DOCUMENT', 'ARCHIVE');
CREATE TYPE "UploadStatus" AS ENUM ('PENDING', 'UPLOADED', 'CANCELED', 'EXPIRED');
CREATE TABLE "upload_sessions" (
  "id" UUID NOT NULL,
  "owner_id" UUID NOT NULL,
  "activity_id" UUID NOT NULL,
  "batch_id" UUID NOT NULL,
  "request_key" VARCHAR(80) NOT NULL,
  "request_hash" CHAR(64) NOT NULL,
  "bucket" VARCHAR(128) NOT NULL,
  "object_key" VARCHAR(255) NOT NULL,
  "original_name" VARCHAR(255) NOT NULL,
  "mime_type" VARCHAR(128) NOT NULL,
  "size_bytes" BIGINT NOT NULL,
  "category" "UploadCategory" NOT NULL,
  "status" "UploadStatus" NOT NULL DEFAULT 'PENDING',
  "etag" VARCHAR(128),
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "uploaded_at" TIMESTAMPTZ(3),
  "canceled_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "upload_sessions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "upload_sessions_size_bytes_check" CHECK ("size_bytes" > 0)
);
CREATE UNIQUE INDEX "upload_sessions_object_key_key" ON "upload_sessions"("object_key");
CREATE UNIQUE INDEX "upload_sessions_owner_id_request_key_key" ON "upload_sessions"("owner_id", "request_key");
CREATE INDEX "upload_sessions_owner_id_status_created_at_idx" ON "upload_sessions"("owner_id", "status", "created_at");
CREATE INDEX "upload_sessions_owner_id_batch_id_status_idx" ON "upload_sessions"("owner_id", "batch_id", "status");
CREATE INDEX "upload_sessions_status_expires_at_idx" ON "upload_sessions"("status", "expires_at");
ALTER TABLE "upload_sessions" ADD CONSTRAINT "upload_sessions_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "upload_sessions" ADD CONSTRAINT "upload_sessions_activity_id_fkey" FOREIGN KEY ("activity_id") REFERENCES "activities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
