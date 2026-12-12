CREATE UNIQUE INDEX "books_catalog_creation_key_key" ON "books"("creation_key") WHERE "source" = 'CATALOG' AND "creation_key" IS NOT NULL;
