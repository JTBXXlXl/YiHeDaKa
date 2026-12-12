CREATE INDEX daily_stats_streak_rank_idx ON user_activity_daily_stats(activity_id, stat_date, current_streak DESC, user_id);
CREATE INDEX monthly_stats_leaderboard_idx ON user_activity_monthly_stats(activity_id, stat_month, leaderboard_completed_days DESC, on_time_days DESC, first_completion_at, id);
CREATE INDEX yearly_stats_leaderboard_idx ON user_activity_yearly_stats(activity_id, stat_year, leaderboard_completed_days DESC, completion_rate DESC, max_streak DESC, id);

CREATE TABLE statistics_calibration_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_key VARCHAR(120) NOT NULL UNIQUE,
  mode VARCHAR(12) NOT NULL,
  status VARCHAR(12) NOT NULL,
  pairs_checked INTEGER NOT NULL DEFAULT 0,
  differences INTEGER NOT NULL DEFAULT 0,
  repaired_pairs INTEGER NOT NULL DEFAULT 0,
  started_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TIMESTAMPTZ(3),
  error_code VARCHAR(100),
  CONSTRAINT calibration_run_mode_check CHECK (mode IN ('DAILY', 'MANUAL')),
  CONSTRAINT calibration_run_status_check CHECK (status IN ('RUNNING', 'COMPLETED', 'FAILED')),
  CONSTRAINT calibration_run_counts_check CHECK (pairs_checked >= 0 AND differences >= 0 AND repaired_pairs >= 0 AND repaired_pairs <= differences)
);
CREATE INDEX calibration_run_status_started_idx ON statistics_calibration_runs(status, started_at DESC);
