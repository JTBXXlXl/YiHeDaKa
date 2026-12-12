CREATE TYPE "MakeupRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'COMPLETED', 'EXPIRED');

CREATE TABLE makeup_rules (
  activity_id UUID PRIMARY KEY REFERENCES activities(id) ON DELETE RESTRICT,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  request_window_days INTEGER NOT NULL DEFAULT 7,
  monthly_quota INTEGER DEFAULT 1,
  activity_quota INTEGER,
  requires_approval BOOLEAN NOT NULL DEFAULT TRUE,
  restore_streak BOOLEAN NOT NULL DEFAULT FALSE,
  count_for_leaderboard BOOLEAN NOT NULL DEFAULT FALSE,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT makeup_rules_window_check CHECK (request_window_days BETWEEN 1 AND 365),
  CONSTRAINT makeup_rules_monthly_quota_check CHECK (monthly_quota IS NULL OR monthly_quota BETWEEN 1 AND 31),
  CONSTRAINT makeup_rules_activity_quota_check CHECK (activity_quota IS NULL OR activity_quota BETWEEN 1 AND 1000),
  CONSTRAINT makeup_rules_version_check CHECK (version > 0)
);

CREATE TABLE makeup_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  activity_id UUID NOT NULL REFERENCES activities(id) ON DELETE RESTRICT,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  target_date DATE NOT NULL,
  reason VARCHAR(500),
  status "MakeupRequestStatus" NOT NULL DEFAULT 'PENDING',
  expires_at TIMESTAMPTZ(3) NOT NULL,
  request_key VARCHAR(80) NOT NULL,
  request_hash CHAR(64) NOT NULL,
  rule_version INTEGER NOT NULL,
  count_for_streak BOOLEAN NOT NULL DEFAULT FALSE,
  count_for_leaderboard BOOLEAN NOT NULL DEFAULT FALSE,
  reviewer_id UUID REFERENCES users(id) ON DELETE RESTRICT,
  review_comment VARCHAR(500),
  reviewed_at TIMESTAMPTZ(3),
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT makeup_requests_rule_version_check CHECK (rule_version > 0),
  CONSTRAINT makeup_requests_user_key_unique UNIQUE (user_id, request_key)
);
CREATE UNIQUE INDEX makeup_requests_active_target_idx ON makeup_requests(activity_id, user_id, target_date)
  WHERE status IN ('PENDING', 'APPROVED', 'COMPLETED');
CREATE INDEX makeup_requests_activity_user_date_idx ON makeup_requests(activity_id, user_id, target_date);
CREATE INDEX makeup_requests_activity_status_expiry_idx ON makeup_requests(activity_id, status, expires_at);
CREATE INDEX makeup_requests_user_created_idx ON makeup_requests(user_id, created_at DESC);

CREATE TABLE makeup_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL UNIQUE REFERENCES makeup_requests(id) ON DELETE RESTRICT,
  submission_id UUID NOT NULL UNIQUE REFERENCES checkin_submissions(id) ON DELETE RESTRICT,
  target_date DATE NOT NULL,
  actual_submitted_at TIMESTAMPTZ(3) NOT NULL,
  count_for_streak BOOLEAN NOT NULL DEFAULT FALSE,
  count_for_leaderboard BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE OR REPLACE FUNCTION enforce_makeup_record_binding() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM makeup_requests request
    JOIN checkin_submissions submission ON submission.id = NEW.submission_id
    WHERE request.id = NEW.request_id
      AND request.activity_id = submission.activity_id
      AND request.user_id = submission.user_id
      AND request.target_date = submission.target_date
      AND request.target_date = NEW.target_date
      AND submission.submitted_at = NEW.actual_submitted_at
      AND request.status = 'COMPLETED'::"MakeupRequestStatus"
  ) THEN
    RAISE EXCEPTION 'makeup record request/submission mismatch';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER makeup_record_binding_gate BEFORE INSERT OR UPDATE ON makeup_records
  FOR EACH ROW EXECUTE FUNCTION enforce_makeup_record_binding();
