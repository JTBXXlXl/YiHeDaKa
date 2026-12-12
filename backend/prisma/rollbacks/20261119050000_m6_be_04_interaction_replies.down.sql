DROP INDEX IF EXISTS checkin_comments_root_idx;
ALTER TABLE checkin_comments DROP CONSTRAINT IF EXISTS checkin_comments_root_fk;
ALTER TABLE checkin_comments DROP CONSTRAINT IF EXISTS checkin_comments_parent_fk;
ALTER TABLE checkin_comments DROP COLUMN IF EXISTS root_id;
ALTER TABLE checkin_comments DROP COLUMN IF EXISTS parent_id;
ALTER TABLE activities DROP COLUMN IF EXISTS interaction_enabled;
