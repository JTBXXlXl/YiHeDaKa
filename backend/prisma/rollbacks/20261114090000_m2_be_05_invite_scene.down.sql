BEGIN;
DROP INDEX IF EXISTS "invites_scene_hash_key";
ALTER TABLE "invites" DROP COLUMN IF EXISTS "scene_hash";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261114090000_m2_be_05_invite_scene';
COMMIT;
