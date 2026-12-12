BEGIN;
DROP TABLE IF EXISTS "invite_claims";
DROP TABLE IF EXISTS "invites";
DROP TYPE IF EXISTS "InviteJoinStatus";
DROP TYPE IF EXISTS "InviteTargetType";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261114080228_m2_be_04_invites';
COMMIT;
