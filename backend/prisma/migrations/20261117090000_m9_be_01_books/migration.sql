CREATE TYPE "BookSource" AS ENUM ('USER_CREATED', 'CATALOG', 'IMPORTED');
CREATE TYPE "BookStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

CREATE TABLE "books" (
  "id" UUID NOT NULL,
  "title" VARCHAR(100) NOT NULL,
  "author" VARCHAR(100),
  "isbn" VARCHAR(13),
  "cover_file_id" UUID,
  "source" "BookSource" NOT NULL DEFAULT 'USER_CREATED',
  "status" "BookStatus" NOT NULL DEFAULT 'ACTIVE',
  "created_by_user_id" UUID NOT NULL,
  "creation_key" VARCHAR(80),
  "creation_hash" CHAR(64),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "books_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "books_created_by_user_id_creation_key_key" ON "books"("created_by_user_id", "creation_key");
CREATE INDEX "books_created_by_user_id_status_created_at_id_idx" ON "books"("created_by_user_id", "status", "created_at", "id");
ALTER TABLE "books" ADD CONSTRAINT "books_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "books" ADD CONSTRAINT "books_cover_file_id_fkey" FOREIGN KEY ("cover_file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "group_books" (
  "group_id" UUID NOT NULL,
  "book_id" UUID NOT NULL,
  "added_by_user_id" UUID NOT NULL,
  "added_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "group_books_pkey" PRIMARY KEY ("group_id", "book_id")
);
CREATE INDEX "group_books_book_id_idx" ON "group_books"("book_id");
ALTER TABLE "group_books" ADD CONSTRAINT "group_books_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "group_books" ADD CONSTRAINT "group_books_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "books"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "activity_book_bindings" (
  "activity_id" UUID NOT NULL,
  "book_id" UUID NOT NULL,
  "bound_by_user_id" UUID NOT NULL,
  "bound_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "activity_book_bindings_pkey" PRIMARY KEY ("activity_id", "book_id")
);
CREATE INDEX "activity_book_bindings_book_id_idx" ON "activity_book_bindings"("book_id");
ALTER TABLE "activity_book_bindings" ADD CONSTRAINT "activity_book_bindings_activity_id_fkey" FOREIGN KEY ("activity_id") REFERENCES "activities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "activity_book_bindings" ADD CONSTRAINT "activity_book_bindings_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "books"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
