ALTER TYPE "UploadCategory" ADD VALUE 'AUDIO';
ALTER TABLE "files" ADD COLUMN "audio_duration_ms" INTEGER;
ALTER TABLE "files" ADD CONSTRAINT "files_audio_duration_ms_check" CHECK ("audio_duration_ms" IS NULL OR ("audio_duration_ms" > 0 AND "audio_duration_ms" <= 600000));
