ALTER TABLE "groups" ADD COLUMN "cover_file_id" UUID, ADD COLUMN "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "activities" ADD COLUMN "cover_file_id" UUID, ADD COLUMN "overview_media_file_id" UUID;
ALTER TABLE "groups" ADD CONSTRAINT "groups_cover_file_id_fkey" FOREIGN KEY ("cover_file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "activities" ADD CONSTRAINT "activities_cover_file_id_fkey" FOREIGN KEY ("cover_file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "activities" ADD CONSTRAINT "activities_overview_media_file_id_fkey" FOREIGN KEY ("overview_media_file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
