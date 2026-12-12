DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM checkin_submission_versions WHERE version_no > 1)
     OR EXISTS (SELECT 1 FROM checkin_submissions WHERE status <> 'VALID'::"SubmissionStatus") THEN
    RAISE EXCEPTION 'Cannot roll back while edited or non-valid submissions exist';
  END IF;
END $$;
DROP TRIGGER IF EXISTS submission_files_owner_guard ON submission_files;
DROP FUNCTION IF EXISTS enforce_submission_file_owner();
ALTER TABLE submission_files DROP CONSTRAINT submission_files_version_file_unique;
ALTER TABLE submission_files ADD CONSTRAINT submission_files_file_id_key UNIQUE (file_id);
DROP TABLE checkin_operations;
DROP TABLE checkin_status_audits;
ALTER TABLE checkin_submission_versions DROP COLUMN change_reason;
ALTER TABLE checkin_submissions DROP CONSTRAINT checkin_deleted_timestamp_check;
ALTER TABLE checkin_submissions DROP COLUMN delete_reason, DROP COLUMN deleted_by, DROP COLUMN deleted_at;
