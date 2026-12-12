ALTER TABLE "books" ADD COLUMN "content_file_id" UUID, ADD COLUMN "content_text" TEXT;
ALTER TABLE "books" ADD CONSTRAINT "books_content_file_id_fkey" FOREIGN KEY ("content_file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
