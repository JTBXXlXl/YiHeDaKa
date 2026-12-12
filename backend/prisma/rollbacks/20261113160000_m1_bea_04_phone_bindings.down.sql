BEGIN;

DROP TABLE IF EXISTS "phone_binding_audit_logs";
DROP TABLE IF EXISTS "user_phone_bindings";
DROP TABLE IF EXISTS "wechat_phone_codes";
DROP TYPE IF EXISTS "PhoneBindingSource";
DROP TYPE IF EXISTS "PhoneBindingStatus";

DELETE FROM "_prisma_migrations"
WHERE "migration_name" = '20261113160000_m1_bea_04_phone_bindings';

COMMIT;
