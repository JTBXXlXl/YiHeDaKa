DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM "books" WHERE "source" = 'CATALOG' OR "visibility" <> 'PRIVATE' OR "review_status" <> 'NONE') THEN
  RAISE EXCEPTION 'public book state exists; backup and forward-fix instead of rollback';
 END IF;
END $$;
DROP INDEX "books_visibility_review_status_status_created_at_id_idx";
ALTER TABLE "books" DROP CONSTRAINT "books_public_review_ck";
ALTER TABLE "books" DROP CONSTRAINT "books_reviewed_by_admin_id_fkey";
ALTER TABLE "books" DROP COLUMN "reviewed_by_admin_id", DROP COLUMN "reviewed_at", DROP COLUMN "review_status", DROP COLUMN "visibility";
ALTER TABLE "books" ALTER COLUMN "created_by_user_id" SET NOT NULL;
DROP TYPE "BookReviewStatus";
DROP TYPE "BookVisibility";
