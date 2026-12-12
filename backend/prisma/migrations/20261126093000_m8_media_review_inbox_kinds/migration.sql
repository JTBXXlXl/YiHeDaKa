ALTER TABLE inbox_messages DROP CONSTRAINT inbox_messages_kind_check;
ALTER TABLE inbox_messages ADD CONSTRAINT inbox_messages_kind_check
  CHECK (kind IN (
    'COMMENT','REPLY','REVIEW','LIKE_SUMMARY','REPORT_RESULT',
    'FILE_REVIEW_REJECTED','FILE_REVIEW_DELAYED','FILE_REVIEW_PASSED'
  ));
