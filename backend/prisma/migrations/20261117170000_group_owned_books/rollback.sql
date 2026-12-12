DROP INDEX "books_group_id_status_created_at_id_idx";
ALTER TABLE "books" DROP CONSTRAINT "books_group_id_fkey";
ALTER TABLE "books" DROP COLUMN "group_id";
