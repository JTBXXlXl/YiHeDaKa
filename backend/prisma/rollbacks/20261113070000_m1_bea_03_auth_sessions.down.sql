BEGIN;
DROP TABLE "auth_sessions";
DROP TABLE "wechat_login_codes";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261113070000_m1_bea_03_auth_sessions';
COMMIT;
