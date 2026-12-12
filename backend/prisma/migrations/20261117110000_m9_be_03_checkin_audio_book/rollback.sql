DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM checkin_submission_versions WHERE book_id IS NOT NULL OR book_title IS NOT NULL) THEN
    RAISE EXCEPTION 'M9-BE-03 rollback requires no book snapshots';
  END IF;
END $$;
ALTER TABLE "checkin_submission_versions" DROP CONSTRAINT IF EXISTS "checkin_submission_versions_book_pair_check";
ALTER TABLE "checkin_submission_versions" DROP CONSTRAINT IF EXISTS "checkin_submission_versions_book_id_fkey";
DROP INDEX IF EXISTS "checkin_submission_versions_book_id_idx";
ALTER TABLE "checkin_submission_versions" DROP COLUMN IF EXISTS "book_title";
ALTER TABLE "checkin_submission_versions" DROP COLUMN IF EXISTS "book_id";
