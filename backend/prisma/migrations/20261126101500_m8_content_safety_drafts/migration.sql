CREATE TABLE content_safety_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind varchar(40) NOT NULL,
  target_id uuid,
  request_key varchar(80) NOT NULL,
  request_hash char(64) NOT NULL,
  decision varchar(16) NOT NULL,
  ciphertext text NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at timestamptz(3) NOT NULL,
  CONSTRAINT content_safety_drafts_kind_check CHECK (kind IN (
    'PROFILE_EDIT','GROUP_EDIT','CATEGORY_EDIT','ACTIVITY_EDIT','PLAN_EDIT',
    'TEMPLATE_EDIT','CHECKIN_SUBMISSION','CHECKIN_ACTION','INTERACTION',
    'MAKEUP_ACTION','SIGNIN_EDIT','REPORT_ACTION','HELP_EDIT','UPLOAD_INTENT'
  )),
  CONSTRAINT content_safety_drafts_decision_check CHECK (decision IN ('RISKY','REVIEW','UNAVAILABLE')),
  CONSTRAINT content_safety_drafts_expiry_check CHECK (expires_at = created_at + INTERVAL '7 days'),
  CONSTRAINT content_safety_drafts_user_kind_key_key UNIQUE (user_id, kind, request_key)
);
CREATE INDEX content_safety_drafts_user_expiry_created_idx
  ON content_safety_drafts (user_id, expires_at, created_at DESC);
CREATE INDEX content_safety_drafts_expiry_idx ON content_safety_drafts (expires_at);

ALTER TABLE inbox_messages DROP CONSTRAINT inbox_messages_kind_check;
ALTER TABLE inbox_messages ADD CONSTRAINT inbox_messages_kind_check CHECK (kind IN (
  'COMMENT','REPLY','REVIEW','LIKE_SUMMARY','REPORT_RESULT',
  'FILE_REVIEW_REJECTED','FILE_REVIEW_DELAYED','FILE_REVIEW_PASSED',
  'CONTENT_DRAFT_NEEDS_EDIT','CONTENT_EDIT_NEEDS_EDIT',
  'CONTENT_SUBMISSION_NEEDS_EDIT','CONTENT_ACTION_NEEDS_EDIT',
  'CONTENT_INTERACTION_NEEDS_EDIT','CONTENT_UPLOAD_NEEDS_EDIT'
));
