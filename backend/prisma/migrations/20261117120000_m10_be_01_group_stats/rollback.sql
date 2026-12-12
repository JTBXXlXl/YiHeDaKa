DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM user_group_weekly_stats LIMIT 1)
    OR EXISTS (SELECT 1 FROM user_group_monthly_stats LIMIT 1) THEN
    RAISE EXCEPTION 'group statistics contain data; use forward repair or snapshot restore';
  END IF;
END $$;
DROP TABLE user_group_monthly_stats;
DROP TABLE user_group_weekly_stats;
