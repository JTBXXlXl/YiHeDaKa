DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM summary_presets LIMIT 1) THEN
    RAISE EXCEPTION 'summary_presets is not empty; use forward repair or backup restore';
  END IF;
END $$;
DROP TABLE summary_presets;
