CREATE TYPE "ExportStatus" AS ENUM ('PENDING', 'PROCESSING', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'EXPIRED');
CREATE TABLE "export_jobs" (
  "id" UUID NOT NULL PRIMARY KEY,
  "creator_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
  "scope_type" VARCHAR(20) NOT NULL,
  "scope_id" UUID NOT NULL,
  "export_type" VARCHAR(30) NOT NULL,
  "fields" JSONB NOT NULL,
  "filters" JSONB NOT NULL,
  "sorts" JSONB,
  "masking_policy" VARCHAR(30) NOT NULL,
  "idempotency_key" VARCHAR(80) NOT NULL,
  "request_hash" CHAR(64) NOT NULL,
  "status" "ExportStatus" NOT NULL DEFAULT 'PENDING',
  "progress" INTEGER NOT NULL DEFAULT 0,
  "row_count" INTEGER,
  "object_key" VARCHAR(200),
  "error_code" VARCHAR(80),
  "expires_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "started_at" TIMESTAMPTZ(3),
  "finished_at" TIMESTAMPTZ(3),
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "export_jobs_progress_check" CHECK ("progress" BETWEEN 0 AND 100),
  CONSTRAINT "export_jobs_row_count_check" CHECK ("row_count" >= 0),
  CONSTRAINT "export_jobs_key_unique" UNIQUE ("creator_id", "idempotency_key")
);
CREATE INDEX "export_jobs_creator_created_idx" ON "export_jobs"("creator_id", "created_at" DESC, "id" DESC);
CREATE INDEX "export_jobs_status_expires_idx" ON "export_jobs"("status", "expires_at");
