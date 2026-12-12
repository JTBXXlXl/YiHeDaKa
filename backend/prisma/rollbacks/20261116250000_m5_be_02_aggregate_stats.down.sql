DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM user_activity_monthly_stats) OR EXISTS (SELECT 1 FROM user_activity_yearly_stats) OR EXISTS (SELECT 1 FROM user_global_stats) THEN
    RAISE EXCEPTION 'aggregate stats exist; use forward repair or backup restore';
  END IF;
END $$;
DROP TABLE IF EXISTS user_global_stats;
DROP TABLE IF EXISTS user_activity_yearly_stats;
DROP TABLE IF EXISTS user_activity_monthly_stats;
