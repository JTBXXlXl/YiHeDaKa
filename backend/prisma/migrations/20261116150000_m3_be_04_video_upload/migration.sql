ALTER TYPE "UploadCategory" ADD VALUE 'VIDEO';
ALTER TABLE "files" ADD COLUMN "video_duration_ms" INTEGER;
ALTER TABLE "files" ADD CONSTRAINT "files_video_duration_ms_check" CHECK ("video_duration_ms" IS NULL OR "video_duration_ms" BETWEEN 1 AND 300000);
