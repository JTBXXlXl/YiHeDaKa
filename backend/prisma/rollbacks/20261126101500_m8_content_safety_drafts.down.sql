-- Only in an isolated environment after confirming no later migration depends on this table.
DELETE FROM inbox_messages WHERE kind IN (
  'CONTENT_DRAFT_NEEDS_EDIT','CONTENT_EDIT_NEEDS_EDIT','CONTENT_SUBMISSION_NEEDS_EDIT',
  'CONTENT_ACTION_NEEDS_EDIT','CONTENT_INTERACTION_NEEDS_EDIT','CONTENT_UPLOAD_NEEDS_EDIT'
);
DROP TABLE IF EXISTS content_safety_drafts;
ALTER TABLE inbox_messages DROP CONSTRAINT inbox_messages_kind_check;
ALTER TABLE inbox_messages ADD CONSTRAINT inbox_messages_kind_check CHECK (kind IN (
  'COMMENT','REPLY','REVIEW','LIKE_SUMMARY','REPORT_RESULT',
  'FILE_REVIEW_REJECTED','FILE_REVIEW_DELAYED','FILE_REVIEW_PASSED'
));
