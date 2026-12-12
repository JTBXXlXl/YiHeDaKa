DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM upload_sessions WHERE category = 'VIDEO'::"UploadCategory")
     OR EXISTS (SELECT 1 FROM files WHERE category = 'VIDEO'::"UploadCategory") THEN
    RAISE EXCEPTION 'Cannot roll back while video uploads exist';
  END IF;
END $$;
ALTER TABLE files DROP CONSTRAINT files_video_duration_ms_check;
ALTER TABLE files DROP COLUMN video_duration_ms;
ALTER TYPE "UploadCategory" RENAME TO "UploadCategory_m3_be_04_old";
CREATE TYPE "UploadCategory" AS ENUM ('IMAGE', 'DOCUMENT', 'ARCHIVE');
ALTER TABLE upload_sessions ALTER COLUMN category TYPE "UploadCategory" USING category::text::"UploadCategory";
ALTER TABLE files ALTER COLUMN category TYPE "UploadCategory" USING category::text::"UploadCategory";
DROP TYPE "UploadCategory_m3_be_04_old";
