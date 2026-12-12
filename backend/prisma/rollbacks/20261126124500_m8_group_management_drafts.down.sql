-- Isolated rollback only after confirming no GROUP_MANAGEMENT drafts remain.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM content_safety_drafts WHERE kind='GROUP_MANAGEMENT') THEN
    RAISE EXCEPTION 'GROUP_MANAGEMENT drafts must be resolved before rollback';
  END IF;
END $$;
ALTER TABLE content_safety_drafts DROP CONSTRAINT content_safety_drafts_kind_check;
ALTER TABLE content_safety_drafts ADD CONSTRAINT content_safety_drafts_kind_check CHECK (kind IN (
  'PROFILE_EDIT','GROUP_EDIT','CATEGORY_EDIT','ACTIVITY_EDIT','PLAN_EDIT',
  'TEMPLATE_EDIT','CHECKIN_SUBMISSION','CHECKIN_ACTION','INTERACTION',
  'MAKEUP_ACTION','SIGNIN_EDIT','REPORT_ACTION','HELP_EDIT','UPLOAD_INTENT'
));
