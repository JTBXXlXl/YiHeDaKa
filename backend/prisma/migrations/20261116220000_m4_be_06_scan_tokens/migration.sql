ALTER TABLE checkin_sessions
  ADD COLUMN token_ttl_seconds INTEGER NOT NULL DEFAULT 45,
  ADD COLUMN rotation_seconds INTEGER NOT NULL DEFAULT 45,
  ADD CONSTRAINT checkin_sessions_token_ttl_check CHECK (token_ttl_seconds BETWEEN 30 AND 60),
  ADD CONSTRAINT checkin_sessions_rotation_check CHECK (rotation_seconds BETWEEN 30 AND 60);

ALTER TABLE signin_records
  ADD COLUMN token_jti VARCHAR(64),
  ADD COLUMN token_round INTEGER,
  ADD CONSTRAINT signin_records_token_source_check CHECK (
    (source = 'ONE_TAP' AND token_jti IS NULL AND token_round IS NULL) OR
    (source = 'QR' AND token_jti IS NOT NULL AND token_round IS NOT NULL)
  );
CREATE UNIQUE INDEX signin_records_token_jti_user_idx ON signin_records(token_jti, user_id);
