-- Only for an isolated, backed-up database with no later migrations or group business data.
BEGIN;
DROP TABLE IF EXISTS "group_applications";
DROP TABLE IF EXISTS "group_members";
DROP TABLE IF EXISTS "groups";
DROP TYPE IF EXISTS "GroupApplicationStatus";
DROP TYPE IF EXISTS "GroupMemberStatus";
DROP TYPE IF EXISTS "GroupRole";
DROP TYPE IF EXISTS "GroupStatus";
DROP TYPE IF EXISTS "GroupJoinPolicy";
DROP TYPE IF EXISTS "GroupVisibility";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261114045148_m2_be_01_groups';
COMMIT;
