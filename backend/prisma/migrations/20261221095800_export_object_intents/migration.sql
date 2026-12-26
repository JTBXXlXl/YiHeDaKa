CREATE TABLE "export_objects" (
  "id" UUID NOT NULL,
  "job_id" UUID NOT NULL,
  "object_key" VARCHAR(200) NOT NULL,
  "state" VARCHAR(20) NOT NULL DEFAULT 'UPLOADING',
  "lease_until" TIMESTAMPTZ(3) NOT NULL,
  "next_cleanup_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_deleted_at" TIMESTAMPTZ(3),
  "last_error_code" VARCHAR(80),
  "cleanup_count" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "export_objects_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "export_objects_state_check" CHECK ("state" IN ('UPLOADING', 'PUBLISHED', 'CLEANUP_PENDING')),
  CONSTRAINT "export_objects_cleanup_count_check" CHECK ("cleanup_count" >= 0),
  CONSTRAINT "export_objects_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "export_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "export_objects_object_key_key" ON "export_objects"("object_key");
CREATE INDEX "export_objects_state_next_cleanup_at_lease_until_idx" ON "export_objects"("state", "next_cleanup_at", "lease_until");
CREATE INDEX "export_objects_job_id_idx" ON "export_objects"("job_id");

-- Protect existing referenced files. Unreferenced historical objects require an
-- independent inventory; this migration does not list or delete storage objects.
INSERT INTO "export_objects" ("id", "job_id", "object_key", "state", "lease_until", "updated_at")
SELECT gen_random_uuid(), "id", "object_key", 'PUBLISHED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "export_jobs" WHERE "object_key" IS NOT NULL;
