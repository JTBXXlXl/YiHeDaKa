DROP INDEX IF EXISTS signin_records_token_jti_user_idx;
ALTER TABLE signin_records DROP CONSTRAINT IF EXISTS signin_records_token_source_check;
ALTER TABLE signin_records DROP COLUMN IF EXISTS token_jti, DROP COLUMN IF EXISTS token_round;
ALTER TABLE checkin_sessions DROP CONSTRAINT IF EXISTS checkin_sessions_token_ttl_check;
ALTER TABLE checkin_sessions DROP CONSTRAINT IF EXISTS checkin_sessions_rotation_check;
ALTER TABLE checkin_sessions DROP COLUMN IF EXISTS token_ttl_seconds, DROP COLUMN IF EXISTS rotation_seconds;
