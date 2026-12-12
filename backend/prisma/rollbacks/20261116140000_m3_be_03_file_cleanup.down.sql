DROP TABLE IF EXISTS "file_deletion_jobs";
DROP TYPE IF EXISTS "FileDeletionReason";
DROP TYPE IF EXISTS "FileDeletionStatus";
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM files WHERE status = 'DELETING'::"FileStatus") THEN
    RAISE EXCEPTION 'Cannot roll back while files are DELETING';
  END IF;
END $$;
ALTER TYPE "FileStatus" RENAME TO "FileStatus_m3_be_03_old";
CREATE TYPE "FileStatus" AS ENUM ('UPLOADED', 'BOUND', 'BLOCKED', 'DELETED');
ALTER TABLE files DROP CONSTRAINT files_deleted_state_check;
ALTER TABLE files ALTER COLUMN status DROP DEFAULT;
ALTER TABLE files ALTER COLUMN status TYPE "FileStatus" USING status::text::"FileStatus";
ALTER TABLE files ALTER COLUMN status SET DEFAULT 'UPLOADED'::"FileStatus";
ALTER TABLE files ADD CONSTRAINT files_deleted_state_check CHECK ((status = 'DELETED') = (deleted_at IS NOT NULL));
DROP TYPE "FileStatus_m3_be_03_old";
