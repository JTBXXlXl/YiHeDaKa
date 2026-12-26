-- Isolated rollback only, after reverting dependent code and assessing new keys.
-- Never discard recovery intents while uploads or cleanup remain outstanding.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM export_objects WHERE state <> 'PUBLISHED') THEN
    RAISE EXCEPTION 'Outstanding export object intents: reconcile before rollback';
  END IF;
END $$;
DROP TABLE export_objects;
