DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM user_activity_daily_stats WHERE completion_source <> 'NONE' OR metric_version <> 1 OR on_time OR current_streak <> 0) THEN
    RAISE EXCEPTION 'daily fact projections exist; use forward repair or backup restore';
  END IF;
END $$;
DROP INDEX IF EXISTS daily_fact_activity_date_idx;
ALTER TABLE user_activity_daily_stats
  DROP CONSTRAINT IF EXISTS daily_fact_streak_check,
  DROP CONSTRAINT IF EXISTS daily_fact_version_check,
  DROP CONSTRAINT IF EXISTS daily_fact_source_check,
  DROP COLUMN IF EXISTS completion_source,
  DROP COLUMN IF EXISTS metric_version;
