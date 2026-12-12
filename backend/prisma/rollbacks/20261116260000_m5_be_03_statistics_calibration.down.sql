DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM statistics_calibration_runs) THEN
    RAISE EXCEPTION 'calibration run history exists; use forward repair or backup restore';
  END IF;
END $$;
DROP TABLE IF EXISTS statistics_calibration_runs;
DROP INDEX IF EXISTS yearly_stats_leaderboard_idx;
DROP INDEX IF EXISTS monthly_stats_leaderboard_idx;
DROP INDEX IF EXISTS daily_stats_streak_rank_idx;
