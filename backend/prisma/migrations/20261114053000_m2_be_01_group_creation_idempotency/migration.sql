ALTER TABLE "groups" ADD COLUMN "creation_key" VARCHAR(80), ADD COLUMN "creation_hash" CHAR(64);
CREATE UNIQUE INDEX "groups_owner_id_creation_key_key" ON "groups"("owner_id", "creation_key");
