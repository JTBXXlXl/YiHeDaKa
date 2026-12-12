ALTER TABLE "activities" ADD COLUMN "overview_media_file_id" UUID;
ALTER TABLE "activities" ADD CONSTRAINT "activities_overview_media_file_id_fkey" FOREIGN KEY ("overview_media_file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
