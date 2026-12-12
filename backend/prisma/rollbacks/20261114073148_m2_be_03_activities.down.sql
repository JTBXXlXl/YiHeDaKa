-- Isolated, backed-up database only, with no later migrations or activity business data.
BEGIN;
DROP TABLE IF EXISTS "activity_members";
DROP TABLE IF EXISTS "activity_rules";
DROP TABLE IF EXISTS "activities";
DROP TYPE IF EXISTS "ActivityMemberStatus";
DROP TYPE IF EXISTS "ActivityMemberRole";
DROP TYPE IF EXISTS "ActivityFrequencyType";
DROP TYPE IF EXISTS "ActivityJoinPolicy";
DROP TYPE IF EXISTS "ActivityVisibility";
DROP TYPE IF EXISTS "ActivityStatus";
DROP TYPE IF EXISTS "ActivityType";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261114073148_m2_be_03_activities';
COMMIT;
