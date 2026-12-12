ALTER TABLE "upload_sessions" ADD COLUMN "filename_wechat_passed_at" TIMESTAMPTZ(3);
ALTER TABLE "files" ADD COLUMN "filename_wechat_passed_at" TIMESTAMPTZ(3);
