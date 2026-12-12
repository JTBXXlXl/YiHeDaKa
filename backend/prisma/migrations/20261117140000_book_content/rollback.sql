ALTER TABLE "books" DROP CONSTRAINT "books_content_file_id_fkey";
ALTER TABLE "books" DROP COLUMN "content_file_id", DROP COLUMN "content_text";
