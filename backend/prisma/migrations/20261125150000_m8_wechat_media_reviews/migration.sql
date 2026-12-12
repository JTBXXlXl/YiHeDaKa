CREATE TABLE "wechat_media_reviews" (
  "file_id" UUID NOT NULL,
  "trace_id" VARCHAR(128),
  "state" VARCHAR(24) NOT NULL DEFAULT 'PENDING',
  "object_key" VARCHAR(255) NOT NULL,
  "etag" VARCHAR(128),
  "attempted_at" TIMESTAMPTZ(3),
  "accepted_at" TIMESTAMPTZ(3),
  "completed_at" TIMESTAMPTZ(3),
  CONSTRAINT "wechat_media_reviews_pkey" PRIMARY KEY ("file_id"),
  CONSTRAINT "wechat_media_reviews_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "wechat_media_reviews_trace_id_key" ON "wechat_media_reviews"("trace_id");
CREATE INDEX "wechat_media_reviews_state_attempted_at_idx" ON "wechat_media_reviews"("state", "attempted_at");
