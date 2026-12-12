DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM inbox_messages
    WHERE kind IN ('FILE_REVIEW_REJECTED','FILE_REVIEW_DELAYED','FILE_REVIEW_PASSED')
  ) THEN
    RAISE EXCEPTION 'Delete or migrate media review inbox messages before rollback';
  END IF;
END $$;

ALTER TABLE inbox_messages DROP CONSTRAINT inbox_messages_kind_check;
ALTER TABLE inbox_messages ADD CONSTRAINT inbox_messages_kind_check
  CHECK (kind IN ('COMMENT','REPLY','REVIEW','LIKE_SUMMARY','REPORT_RESULT'));
