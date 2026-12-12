CREATE TABLE user_group_weekly_stats (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES groups(id) ON DELETE RESTRICT,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  week_start DATE NOT NULL,
  completed_days INTEGER NOT NULL DEFAULT 0,
  leaderboard_completed_days INTEGER NOT NULL DEFAULT 0,
  book_count INTEGER NOT NULL DEFAULT 0,
  recording_count INTEGER NOT NULL DEFAULT 0,
  recording_duration_ms BIGINT NOT NULL DEFAULT 0,
  on_time_days INTEGER NOT NULL DEFAULT 0,
  first_completion_at TIMESTAMPTZ(3),
  metric_version SMALLINT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT group_weekly_stats_key UNIQUE (group_id, user_id, week_start),
  CONSTRAINT group_weekly_monday CHECK (EXTRACT(ISODOW FROM week_start) = 1),
  CONSTRAINT group_weekly_nonnegative CHECK (completed_days >= 0 AND leaderboard_completed_days >= 0 AND book_count >= 0 AND recording_count >= 0 AND recording_duration_ms >= 0 AND on_time_days >= 0),
  CONSTRAINT group_weekly_days_bound CHECK (leaderboard_completed_days <= completed_days AND on_time_days <= completed_days),
  CONSTRAINT group_weekly_version CHECK (metric_version > 0)
);
CREATE INDEX group_weekly_completed_rank_idx ON user_group_weekly_stats(group_id, week_start, leaderboard_completed_days DESC, user_id);
CREATE INDEX group_weekly_book_rank_idx ON user_group_weekly_stats(group_id, week_start, book_count DESC, user_id);
CREATE INDEX group_weekly_recording_rank_idx ON user_group_weekly_stats(group_id, week_start, recording_count DESC, user_id);
CREATE INDEX group_weekly_duration_rank_idx ON user_group_weekly_stats(group_id, week_start, recording_duration_ms DESC, user_id);

CREATE TABLE user_group_monthly_stats (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES groups(id) ON DELETE RESTRICT,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  stat_month DATE NOT NULL,
  completed_days INTEGER NOT NULL DEFAULT 0,
  leaderboard_completed_days INTEGER NOT NULL DEFAULT 0,
  book_count INTEGER NOT NULL DEFAULT 0,
  recording_count INTEGER NOT NULL DEFAULT 0,
  recording_duration_ms BIGINT NOT NULL DEFAULT 0,
  on_time_days INTEGER NOT NULL DEFAULT 0,
  first_completion_at TIMESTAMPTZ(3),
  metric_version SMALLINT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT group_monthly_stats_key UNIQUE (group_id, user_id, stat_month),
  CONSTRAINT group_monthly_month_start CHECK (EXTRACT(DAY FROM stat_month) = 1),
  CONSTRAINT group_monthly_nonnegative CHECK (completed_days >= 0 AND leaderboard_completed_days >= 0 AND book_count >= 0 AND recording_count >= 0 AND recording_duration_ms >= 0 AND on_time_days >= 0),
  CONSTRAINT group_monthly_days_bound CHECK (leaderboard_completed_days <= completed_days AND on_time_days <= completed_days),
  CONSTRAINT group_monthly_version CHECK (metric_version > 0)
);
CREATE INDEX group_monthly_completed_rank_idx ON user_group_monthly_stats(group_id, stat_month, leaderboard_completed_days DESC, user_id);
CREATE INDEX group_monthly_book_rank_idx ON user_group_monthly_stats(group_id, stat_month, book_count DESC, user_id);
CREATE INDEX group_monthly_recording_rank_idx ON user_group_monthly_stats(group_id, stat_month, recording_count DESC, user_id);
CREATE INDEX group_monthly_duration_rank_idx ON user_group_monthly_stats(group_id, stat_month, recording_duration_ms DESC, user_id);
