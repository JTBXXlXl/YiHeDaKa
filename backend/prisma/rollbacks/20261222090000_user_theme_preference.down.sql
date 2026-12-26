-- Isolated environment only, after rolling application code back. This discards saved themes.
ALTER TABLE "users" DROP CONSTRAINT "users_theme_id_check";
ALTER TABLE "users" DROP COLUMN "theme_id";
