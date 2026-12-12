-- Only for an isolated environment after verifying no later migration depends on these columns.
-- In production, prefer a forward repair so the review provenance is preserved.
ALTER TABLE "files" DROP COLUMN "filename_wechat_passed_at";
ALTER TABLE "upload_sessions" DROP COLUMN "filename_wechat_passed_at";
