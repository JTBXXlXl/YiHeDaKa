ALTER TABLE "activities" DROP CONSTRAINT IF EXISTS "activities_overview_media_file_id_fkey";
ALTER TABLE "activities" DROP COLUMN IF EXISTS "overview_media_file_id";
