BEGIN;
DROP INDEX IF EXISTS "groups_owner_id_creation_key_key";
ALTER TABLE "groups" DROP COLUMN IF EXISTS "creation_hash", DROP COLUMN IF EXISTS "creation_key";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261114053000_m2_be_01_group_creation_idempotency';
COMMIT;
