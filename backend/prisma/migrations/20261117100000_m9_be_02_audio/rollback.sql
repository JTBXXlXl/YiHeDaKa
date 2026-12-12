BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM upload_sessions WHERE category = 'AUDIO'::"UploadCategory")
    OR EXISTS (SELECT 1 FROM files WHERE category = 'AUDIO'::"UploadCategory") THEN
    RAISE EXCEPTION 'M9-BE-02 rollback requires no AUDIO upload sessions or files';
  END IF;
END $$;
ALTER TABLE "files" DROP CONSTRAINT IF EXISTS "files_audio_duration_ms_check";
ALTER TABLE "files" DROP COLUMN IF EXISTS "audio_duration_ms";
ALTER TYPE "UploadCategory" RENAME TO "UploadCategory_m9_old";
CREATE TYPE "UploadCategory" AS ENUM ('IMAGE', 'DOCUMENT', 'ARCHIVE', 'VIDEO');
ALTER TABLE "upload_sessions" ALTER COLUMN "category" TYPE "UploadCategory" USING "category"::text::"UploadCategory";
ALTER TABLE "files" ALTER COLUMN "category" TYPE "UploadCategory" USING "category"::text::"UploadCategory";
DROP TYPE "UploadCategory_m9_old";
COMMIT;
