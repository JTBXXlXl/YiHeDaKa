CREATE TABLE user_weekly_reading_stats (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  week_start DATE NOT NULL,
  completed_days INTEGER NOT NULL DEFAULT 0,
  leaderboard_completed_days INTEGER NOT NULL DEFAULT 0,
  book_count INTEGER NOT NULL DEFAULT 0,
  recording_count INTEGER NOT NULL DEFAULT 0,
  recording_duration_ms BIGINT NOT NULL DEFAULT 0,
  metric_version SMALLINT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, week_start),
  CONSTRAINT reading_weekly_monday CHECK (EXTRACT(ISODOW FROM week_start) = 1),
  CONSTRAINT reading_weekly_nonnegative CHECK (completed_days >= 0 AND leaderboard_completed_days >= 0 AND book_count >= 0 AND recording_count >= 0 AND recording_duration_ms >= 0),
  CONSTRAINT reading_weekly_days_bound CHECK (leaderboard_completed_days <= completed_days),
  CONSTRAINT reading_weekly_version CHECK (metric_version > 0)
);
CREATE INDEX reading_weekly_completed_rank_idx ON user_weekly_reading_stats(week_start, leaderboard_completed_days DESC, user_id);
CREATE INDEX reading_weekly_book_rank_idx ON user_weekly_reading_stats(week_start, book_count DESC, user_id);
CREATE INDEX reading_weekly_recording_rank_idx ON user_weekly_reading_stats(week_start, recording_count DESC, user_id);
CREATE INDEX reading_weekly_duration_rank_idx ON user_weekly_reading_stats(week_start, recording_duration_ms DESC, user_id);

CREATE TABLE user_monthly_reading_stats (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  stat_month DATE NOT NULL,
  completed_days INTEGER NOT NULL DEFAULT 0,
  leaderboard_completed_days INTEGER NOT NULL DEFAULT 0,
  book_count INTEGER NOT NULL DEFAULT 0,
  recording_count INTEGER NOT NULL DEFAULT 0,
  recording_duration_ms BIGINT NOT NULL DEFAULT 0,
  metric_version SMALLINT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, stat_month),
  CONSTRAINT reading_monthly_month_start CHECK (EXTRACT(DAY FROM stat_month) = 1),
  CONSTRAINT reading_monthly_nonnegative CHECK (completed_days >= 0 AND leaderboard_completed_days >= 0 AND book_count >= 0 AND recording_count >= 0 AND recording_duration_ms >= 0),
  CONSTRAINT reading_monthly_days_bound CHECK (leaderboard_completed_days <= completed_days),
  CONSTRAINT reading_monthly_version CHECK (metric_version > 0)
);
CREATE INDEX reading_monthly_completed_rank_idx ON user_monthly_reading_stats(stat_month, leaderboard_completed_days DESC, user_id);
CREATE INDEX reading_monthly_book_rank_idx ON user_monthly_reading_stats(stat_month, book_count DESC, user_id);
CREATE INDEX reading_monthly_recording_rank_idx ON user_monthly_reading_stats(stat_month, recording_count DESC, user_id);
CREATE INDEX reading_monthly_duration_rank_idx ON user_monthly_reading_stats(stat_month, recording_duration_ms DESC, user_id);
