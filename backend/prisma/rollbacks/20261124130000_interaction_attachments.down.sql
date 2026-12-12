-- Rollback interaction attachment tables. Safe only when both tables are empty
-- or after confirming no live comment/review media depends on them.
DELETE FROM "checkin_review_files";
DELETE FROM "checkin_comment_files";
DROP TABLE IF EXISTS "checkin_review_files";
DROP TABLE IF EXISTS "checkin_comment_files";
