-- AlterTable
ALTER TABLE "checkin_comments" ALTER COLUMN "content" SET DEFAULT '';

-- AlterTable
ALTER TABLE "checkin_reviews" ALTER COLUMN "content" SET DEFAULT '';

-- CreateTable
CREATE TABLE "checkin_comment_files" (
    "id" UUID NOT NULL,
    "comment_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "position" SMALLINT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "checkin_comment_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "checkin_review_files" (
    "id" UUID NOT NULL,
    "review_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "position" SMALLINT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "checkin_review_files_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "checkin_comment_files_file_id_key" ON "checkin_comment_files"("file_id");

-- CreateIndex
CREATE UNIQUE INDEX "checkin_comment_files_comment_id_position_key" ON "checkin_comment_files"("comment_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "checkin_comment_files_comment_id_file_id_key" ON "checkin_comment_files"("comment_id", "file_id");

-- CreateIndex
CREATE INDEX "checkin_comment_files_comment_id_idx" ON "checkin_comment_files"("comment_id");

-- CreateIndex
CREATE UNIQUE INDEX "checkin_review_files_file_id_key" ON "checkin_review_files"("file_id");

-- CreateIndex
CREATE UNIQUE INDEX "checkin_review_files_review_id_position_key" ON "checkin_review_files"("review_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "checkin_review_files_review_id_file_id_key" ON "checkin_review_files"("review_id", "file_id");

-- CreateIndex
CREATE INDEX "checkin_review_files_review_id_idx" ON "checkin_review_files"("review_id");

-- AddForeignKey
ALTER TABLE "checkin_comment_files" ADD CONSTRAINT "checkin_comment_files_comment_id_fkey" FOREIGN KEY ("comment_id") REFERENCES "checkin_comments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkin_comment_files" ADD CONSTRAINT "checkin_comment_files_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkin_review_files" ADD CONSTRAINT "checkin_review_files_review_id_fkey" FOREIGN KEY ("review_id") REFERENCES "checkin_reviews"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkin_review_files" ADD CONSTRAINT "checkin_review_files_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;