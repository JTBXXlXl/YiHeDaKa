ALTER TABLE "invites" ADD COLUMN "scene_hash" CHAR(64);
CREATE UNIQUE INDEX "invites_scene_hash_key" ON "invites"("scene_hash");
