ALTER TABLE "activities" ADD COLUMN "overview_media_file_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];
