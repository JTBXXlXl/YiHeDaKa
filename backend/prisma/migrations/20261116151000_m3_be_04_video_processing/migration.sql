CREATE TYPE "VideoProcessingStatus" AS ENUM ('PENDING', 'RUNNING', 'FAILED', 'DEAD_LETTER', 'READY');
CREATE TYPE "VideoTranscodeStatus" AS ENUM ('NOT_REQUESTED', 'PENDING', 'RUNNING', 'FAILED', 'READY');
CREATE TABLE "video_processing_jobs" (
  "id" UUID NOT NULL,
  "file_id" UUID NOT NULL,
  "cover_status" "VideoProcessingStatus" NOT NULL DEFAULT 'PENDING',
  "cover_object_key" VARCHAR(255),
  "transcode_status" "VideoTranscodeStatus" NOT NULL DEFAULT 'NOT_REQUESTED',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lease_until" TIMESTAMPTZ(3),
  "last_error_code" VARCHAR(64),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "video_processing_jobs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "video_processing_jobs_attempts_check" CHECK ("attempts" >= 0)
);
CREATE UNIQUE INDEX "video_processing_jobs_file_id_key" ON "video_processing_jobs"("file_id");
CREATE UNIQUE INDEX "video_processing_jobs_cover_object_key_key" ON "video_processing_jobs"("cover_object_key");
CREATE INDEX "video_processing_jobs_cover_status_next_attempt_at_idx" ON "video_processing_jobs"("cover_status", "next_attempt_at");
CREATE INDEX "video_processing_jobs_cover_status_lease_until_idx" ON "video_processing_jobs"("cover_status", "lease_until");
ALTER TABLE "video_processing_jobs" ADD CONSTRAINT "video_processing_jobs_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
