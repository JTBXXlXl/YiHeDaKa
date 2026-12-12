CREATE TYPE "CheckinSessionStatus" AS ENUM ('OPEN', 'CLOSED');

CREATE TABLE checkin_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  activity_id UUID NOT NULL REFERENCES activities(id) ON DELETE RESTRICT,
  title VARCHAR(100) NOT NULL,
  starts_at TIMESTAMPTZ(3) NOT NULL,
  ends_at TIMESTAMPTZ(3) NOT NULL,
  status "CheckinSessionStatus" NOT NULL DEFAULT 'OPEN',
  creation_key VARCHAR(80) NOT NULL,
  creation_hash CHAR(64) NOT NULL,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  closed_at TIMESTAMPTZ(3),
  CONSTRAINT checkin_sessions_window_check CHECK (ends_at > starts_at),
  CONSTRAINT checkin_sessions_title_check CHECK (length(trim(title)) > 0),
  CONSTRAINT checkin_sessions_creator_key_unique UNIQUE (created_by, creation_key)
);
CREATE INDEX checkin_sessions_activity_start_idx ON checkin_sessions(activity_id, starts_at);

CREATE TABLE signin_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES checkin_sessions(id) ON DELETE RESTRICT,
  activity_id UUID NOT NULL REFERENCES activities(id) ON DELETE RESTRICT,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  target_date DATE NOT NULL,
  signed_at TIMESTAMPTZ(3) NOT NULL,
  source VARCHAR(20) NOT NULL DEFAULT 'ONE_TAP',
  CONSTRAINT signin_records_source_check CHECK (source IN ('ONE_TAP', 'QR')),
  CONSTRAINT signin_records_session_user_unique UNIQUE (session_id, user_id)
);
CREATE INDEX signin_records_activity_date_idx ON signin_records(activity_id, target_date);

CREATE OR REPLACE FUNCTION enforce_signin_record_activity() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM checkin_sessions WHERE id = NEW.session_id AND activity_id = NEW.activity_id) THEN
    RAISE EXCEPTION 'signin record activity does not match session';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER signin_records_activity_gate BEFORE INSERT OR UPDATE ON signin_records
  FOR EACH ROW EXECUTE FUNCTION enforce_signin_record_activity();
