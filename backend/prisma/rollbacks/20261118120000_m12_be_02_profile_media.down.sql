ALTER TABLE "activities" DROP CONSTRAINT IF EXISTS "activities_overview_media_file_id_fkey", DROP CONSTRAINT IF EXISTS "activities_cover_file_id_fkey";
ALTER TABLE "groups" DROP CONSTRAINT IF EXISTS "groups_cover_file_id_fkey";
ALTER TABLE "activities" DROP COLUMN IF EXISTS "overview_media_file_id", DROP COLUMN IF EXISTS "cover_file_id";
ALTER TABLE "groups" DROP COLUMN IF EXISTS "tags", DROP COLUMN IF EXISTS "cover_file_id";
