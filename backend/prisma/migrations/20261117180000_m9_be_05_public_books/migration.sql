CREATE TYPE "BookVisibility" AS ENUM ('PRIVATE', 'PUBLIC');
CREATE TYPE "BookReviewStatus" AS ENUM ('NONE', 'PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN');
ALTER TABLE "books" ALTER COLUMN "created_by_user_id" DROP NOT NULL;
ALTER TABLE "books" ADD COLUMN "visibility" "BookVisibility" NOT NULL DEFAULT 'PRIVATE';
ALTER TABLE "books" ADD COLUMN "review_status" "BookReviewStatus" NOT NULL DEFAULT 'NONE';
ALTER TABLE "books" ADD COLUMN "reviewed_at" TIMESTAMPTZ(3);
ALTER TABLE "books" ADD COLUMN "reviewed_by_admin_id" UUID;
ALTER TABLE "books" ADD CONSTRAINT "books_reviewed_by_admin_id_fkey" FOREIGN KEY ("reviewed_by_admin_id") REFERENCES "admin_accounts"("id") ON DELETE RESTRICT;
ALTER TABLE "books" ADD CONSTRAINT "books_public_review_ck" CHECK (
  ("source" = 'CATALOG' AND "created_by_user_id" IS NULL AND "visibility" = 'PUBLIC' AND "review_status" = 'APPROVED')
  OR ("source" <> 'CATALOG' AND "created_by_user_id" IS NOT NULL AND (
    ("visibility" = 'PUBLIC' AND "review_status" = 'APPROVED')
    OR ("visibility" = 'PRIVATE' AND "review_status" <> 'APPROVED')
  ))
);
CREATE INDEX "books_visibility_review_status_status_created_at_id_idx" ON "books"("visibility", "review_status", "status", "created_at" DESC, "id" DESC);
