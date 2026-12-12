ALTER TABLE "checkin_submission_versions" ADD COLUMN "book_id" UUID;
ALTER TABLE "checkin_submission_versions" ADD COLUMN "book_title" VARCHAR(100);
CREATE INDEX "checkin_submission_versions_book_id_idx" ON "checkin_submission_versions"("book_id");
ALTER TABLE "checkin_submission_versions" ADD CONSTRAINT "checkin_submission_versions_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "books"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "checkin_submission_versions" ADD CONSTRAINT "checkin_submission_versions_book_pair_check" CHECK (("book_id" IS NULL AND "book_title" IS NULL) OR ("book_id" IS NOT NULL AND "book_title" IS NOT NULL));
