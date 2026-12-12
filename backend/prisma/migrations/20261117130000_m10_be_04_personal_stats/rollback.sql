DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM user_weekly_reading_stats LIMIT 1)
    OR EXISTS (SELECT 1 FROM user_monthly_reading_stats LIMIT 1) THEN
    RAISE EXCEPTION 'personal statistics contain data; use forward repair or snapshot restore';
  END IF;
END $$;
DROP TABLE user_monthly_reading_stats;
DROP TABLE user_weekly_reading_stats;
