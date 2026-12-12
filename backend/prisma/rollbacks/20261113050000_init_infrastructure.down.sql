BEGIN;

DROP TABLE IF EXISTS "processed_events";
DROP TABLE IF EXISTS "outbox_events";
DROP TABLE IF EXISTS "audit_logs";
DROP TABLE IF EXISTS "users";

DROP TYPE IF EXISTS "OutboxStatus";
DROP TYPE IF EXISTS "UserStatus";

DELETE FROM "_prisma_migrations"
WHERE "migration_name" = '20261113050000_init_infrastructure';

COMMIT;
