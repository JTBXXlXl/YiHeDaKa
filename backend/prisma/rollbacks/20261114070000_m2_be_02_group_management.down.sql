-- Isolated, backed-up database only. No later migration or group management history may depend on these objects.
BEGIN;
DROP TABLE IF EXISTS "group_management_logs";
DROP INDEX IF EXISTS "group_members_one_active_owner";
ALTER TABLE "group_members" DROP COLUMN IF EXISTS "disabled_until";
DROP TYPE IF EXISTS "GroupManagementAction";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261114070000_m2_be_02_group_management';
COMMIT;
