DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM group_management_logs WHERE action::text = 'AUDIO_PREVIEW_GRANTED') THEN
    RAISE EXCEPTION 'audio preview audit rows exist; backup and forward-fix instead of rollback';
  END IF;
END $$;
ALTER TABLE group_management_logs ALTER COLUMN action TYPE text USING action::text;
DROP TYPE "GroupManagementAction";
CREATE TYPE "GroupManagementAction" AS ENUM ('MEMBER_REMOVED','ADMIN_GRANTED','ADMIN_REVOKED','MEMBER_DISABLED','MEMBER_ENABLED','MEMBER_AUTO_ENABLED','MEMBER_LEFT','OWNER_TRANSFERRED','GROUP_DISSOLVED');
ALTER TABLE group_management_logs ALTER COLUMN action TYPE "GroupManagementAction" USING action::"GroupManagementAction";
