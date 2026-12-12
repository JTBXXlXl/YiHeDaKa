CREATE TYPE "SubmissionStatus" AS ENUM ('VALID', 'DELETED', 'REJECTED', 'VOIDED');
CREATE TYPE "SubmissionChangeType" AS ENUM ('CREATE', 'EDIT', 'RESTORE');

CREATE TABLE checkin_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  activity_id UUID NOT NULL REFERENCES activities(id) ON DELETE RESTRICT,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  target_date DATE NOT NULL,
  current_version INTEGER NOT NULL DEFAULT 1,
  status "SubmissionStatus" NOT NULL DEFAULT 'VALID',
  submitted_at TIMESTAMPTZ(3) NOT NULL,
  idempotency_key VARCHAR(80) NOT NULL,
  request_hash CHAR(64) NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT checkin_submissions_version_check CHECK (current_version > 0),
  CONSTRAINT checkin_submissions_user_key_unique UNIQUE (user_id, idempotency_key)
);
CREATE INDEX checkin_submissions_activity_date_idx ON checkin_submissions(activity_id, target_date, submitted_at DESC);
CREATE INDEX checkin_submissions_user_date_idx ON checkin_submissions(user_id, target_date, submitted_at DESC);

CREATE TABLE checkin_submission_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id UUID NOT NULL REFERENCES checkin_submissions(id) ON DELETE RESTRICT,
  version_no INTEGER NOT NULL,
  content_text TEXT,
  change_type "SubmissionChangeType" NOT NULL,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT checkin_versions_number_check CHECK (version_no > 0),
  CONSTRAINT checkin_versions_submission_number_unique UNIQUE (submission_id, version_no)
);

CREATE TABLE submission_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_version_id UUID NOT NULL REFERENCES checkin_submission_versions(id) ON DELETE RESTRICT,
  file_id UUID NOT NULL UNIQUE REFERENCES files(id) ON DELETE RESTRICT,
  position SMALLINT NOT NULL,
  CONSTRAINT submission_files_position_check CHECK (position >= 0),
  CONSTRAINT submission_files_version_position_unique UNIQUE (submission_version_id, position)
);

DROP TRIGGER submission_locations_binding_gate ON submission_locations;
DROP FUNCTION block_unbound_submission_location();
ALTER TABLE submission_locations ADD CONSTRAINT submission_locations_version_fk
  FOREIGN KEY (submission_version_id) REFERENCES checkin_submission_versions(id) ON DELETE CASCADE;
