DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM checkin_submissions) THEN
    RAISE EXCEPTION 'Cannot roll back while checkin submissions exist';
  END IF;
END $$;
ALTER TABLE submission_locations DROP CONSTRAINT submission_locations_version_fk;
CREATE FUNCTION block_unbound_submission_location() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'submission_locations writes require M4-BE-01 submission_versions FK';
END;
$$;
CREATE TRIGGER submission_locations_binding_gate
BEFORE INSERT OR UPDATE ON submission_locations
FOR EACH ROW EXECUTE FUNCTION block_unbound_submission_location();
DROP TABLE submission_files;
DROP TABLE checkin_submission_versions;
DROP TABLE checkin_submissions;
DROP TYPE "SubmissionChangeType";
DROP TYPE "SubmissionStatus";
