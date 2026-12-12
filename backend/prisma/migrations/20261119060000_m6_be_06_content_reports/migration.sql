CREATE TABLE content_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL REFERENCES checkin_submissions(id) ON DELETE RESTRICT,
  target_type varchar(32) NOT NULL CHECK (target_type IN ('CHECKIN_SUBMISSION','CHECKIN_COMMENT','CHECKIN_REVIEW')),
  target_id uuid NOT NULL,
  reporter_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  reason varchar(16) NOT NULL CHECK (reason IN ('SPAM','ABUSE','ILLEGAL','OTHER')),
  description varchar(200),
  status varchar(16) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','IN_REVIEW','RESOLVED','REJECTED')),
  action varchar(16) CHECK (action IN ('HIDE','NO_ACTION','DELETE_SOFT')),
  reviewer_id uuid REFERENCES users(id) ON DELETE RESTRICT,
  resolution varchar(500),
  reviewed_at timestamptz(3),
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT content_reports_other_description CHECK (reason <> 'OTHER' OR length(trim(coalesce(description,''))) BETWEEN 1 AND 200)
);
CREATE INDEX content_reports_submission_status_created_idx ON content_reports(submission_id,status,created_at DESC);
CREATE INDEX content_reports_target_type_target_id_idx ON content_reports(target_type,target_id);
CREATE INDEX content_reports_reporter_created_idx ON content_reports(reporter_id,created_at DESC);
CREATE UNIQUE INDEX content_reports_one_open_per_reporter_target ON content_reports(reporter_id,target_type,target_id)
  WHERE status IN ('OPEN','IN_REVIEW');
