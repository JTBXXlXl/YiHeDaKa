CREATE TABLE "checkin_likes" (
  "id" UUID NOT NULL,
  "submission_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "checkin_likes_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "checkin_likes_submission_id_user_id_key" ON "checkin_likes"("submission_id", "user_id");
CREATE INDEX "checkin_likes_submission_id_created_at_idx" ON "checkin_likes"("submission_id", "created_at" DESC);
ALTER TABLE "checkin_likes" ADD CONSTRAINT "checkin_likes_submission_id_fkey" FOREIGN KEY ("submission_id") REFERENCES "checkin_submissions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "checkin_likes" ADD CONSTRAINT "checkin_likes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "checkin_comments" (
  "id" UUID NOT NULL,
  "submission_id" UUID NOT NULL,
  "author_id" UUID NOT NULL,
  "request_key" VARCHAR(80) NOT NULL,
  "content" VARCHAR(500) NOT NULL,
  "deleted_at" TIMESTAMPTZ(3),
  "deleted_by" UUID,
  "delete_reason" VARCHAR(500),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "checkin_comments_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "checkin_comments_author_id_request_key_key" ON "checkin_comments"("author_id", "request_key");
CREATE INDEX "checkin_comments_submission_id_deleted_at_created_at_idx" ON "checkin_comments"("submission_id", "deleted_at", "created_at" DESC);
ALTER TABLE "checkin_comments" ADD CONSTRAINT "checkin_comments_submission_id_fkey" FOREIGN KEY ("submission_id") REFERENCES "checkin_submissions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "checkin_comments" ADD CONSTRAINT "checkin_comments_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "checkin_reviews" (
  "id" UUID NOT NULL,
  "submission_id" UUID NOT NULL,
  "author_id" UUID NOT NULL,
  "request_key" VARCHAR(80) NOT NULL,
  "content" VARCHAR(500) NOT NULL,
  "deleted_at" TIMESTAMPTZ(3),
  "deleted_by" UUID,
  "delete_reason" VARCHAR(500),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "checkin_reviews_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "checkin_reviews_author_id_request_key_key" ON "checkin_reviews"("author_id", "request_key");
CREATE INDEX "checkin_reviews_submission_id_deleted_at_created_at_idx" ON "checkin_reviews"("submission_id", "deleted_at", "created_at" DESC);
ALTER TABLE "checkin_reviews" ADD CONSTRAINT "checkin_reviews_submission_id_fkey" FOREIGN KEY ("submission_id") REFERENCES "checkin_submissions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "checkin_reviews" ADD CONSTRAINT "checkin_reviews_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
