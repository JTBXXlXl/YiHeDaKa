ALTER TABLE checkin_submissions
  ADD COLUMN deleted_at TIMESTAMPTZ(3),
  ADD COLUMN deleted_by UUID,
  ADD COLUMN delete_reason VARCHAR(500),
  ADD CONSTRAINT checkin_deleted_timestamp_check CHECK (status <> 'DELETED'::"SubmissionStatus" OR deleted_at IS NOT NULL);
ALTER TABLE checkin_submission_versions ADD COLUMN change_reason VARCHAR(500);

CREATE TABLE checkin_status_audits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id UUID NOT NULL REFERENCES checkin_submissions(id) ON DELETE RESTRICT,
  from_status "SubmissionStatus" NOT NULL,
  to_status "SubmissionStatus" NOT NULL,
  actor_id UUID NOT NULL,
  reason VARCHAR(500),
  request_id VARCHAR(80) NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT checkin_status_audits_transition_check CHECK (from_status <> to_status)
);
CREATE INDEX checkin_status_audits_submission_time_idx ON checkin_status_audits(submission_id, created_at);

CREATE TABLE checkin_operations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id UUID NOT NULL REFERENCES checkin_submissions(id) ON DELETE RESTRICT,
  actor_id UUID NOT NULL,
  request_key VARCHAR(80) NOT NULL,
  request_hash CHAR(64) NOT NULL,
  operation VARCHAR(20) NOT NULL,
  version_id UUID,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT checkin_operations_actor_key_unique UNIQUE (actor_id, request_key),
  CONSTRAINT checkin_operations_type_check CHECK (operation IN ('EDIT', 'DELETE', 'RESTORE', 'VOID'))
);
CREATE INDEX checkin_operations_submission_time_idx ON checkin_operations(submission_id, created_at);

ALTER TABLE submission_files DROP CONSTRAINT submission_files_file_id_key;
ALTER TABLE submission_files ADD CONSTRAINT submission_files_version_file_unique UNIQUE (submission_version_id, file_id);

CREATE FUNCTION enforce_submission_file_owner() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE existing_submission UUID;
DECLARE requested_submission UUID;
BEGIN
  PERFORM 1 FROM files WHERE id = NEW.file_id FOR UPDATE;
  SELECT submission_id INTO requested_submission FROM checkin_submission_versions WHERE id = NEW.submission_version_id;
  SELECT v.submission_id INTO existing_submission
    FROM submission_files sf JOIN checkin_submission_versions v ON v.id = sf.submission_version_id
    WHERE sf.file_id = NEW.file_id LIMIT 1;
  IF existing_submission IS NOT NULL AND existing_submission <> requested_submission THEN
    RAISE EXCEPTION 'File is bound to another submission';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER submission_files_owner_guard BEFORE INSERT ON submission_files
  FOR EACH ROW EXECUTE FUNCTION enforce_submission_file_owner();
