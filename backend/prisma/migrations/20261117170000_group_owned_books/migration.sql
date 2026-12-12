ALTER TABLE "books" ADD COLUMN "group_id" UUID;
ALTER TABLE "books" ADD CONSTRAINT "books_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "books_group_id_status_created_at_id_idx" ON "books"("group_id", "status", "created_at", "id");
