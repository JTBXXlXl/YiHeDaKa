CREATE TABLE user_activity_monthly_stats (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  activity_id UUID NOT NULL REFERENCES activities(id) ON DELETE RESTRICT,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  stat_month DATE NOT NULL,
  required_days INTEGER NOT NULL DEFAULT 0,
  completed_days INTEGER NOT NULL DEFAULT 0,
  submission_count INTEGER NOT NULL DEFAULT 0,
  on_time_days INTEGER NOT NULL DEFAULT 0,
  makeup_completed_days INTEGER NOT NULL DEFAULT 0,
  leaderboard_completed_days INTEGER NOT NULL DEFAULT 0,
  max_streak INTEGER NOT NULL DEFAULT 0,
  first_completion_at TIMESTAMPTZ(3),
  completion_rate NUMERIC(7,4) NOT NULL DEFAULT 0,
  metric_version SMALLINT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT monthly_stats_key UNIQUE (activity_id, user_id, stat_month),
  CONSTRAINT monthly_stats_month_start CHECK (EXTRACT(DAY FROM stat_month) = 1),
  CONSTRAINT monthly_stats_nonnegative CHECK (required_days >= 0 AND completed_days >= 0 AND submission_count >= 0 AND on_time_days >= 0 AND makeup_completed_days >= 0 AND leaderboard_completed_days >= 0 AND max_streak >= 0),
  CONSTRAINT monthly_stats_rate CHECK (completion_rate BETWEEN 0 AND 1),
  CONSTRAINT monthly_stats_version CHECK (metric_version > 0)
);
CREATE INDEX monthly_stats_rank_idx ON user_activity_monthly_stats(activity_id, stat_month, completed_days DESC, on_time_days DESC, first_completion_at);
CREATE INDEX monthly_stats_user_month_idx ON user_activity_monthly_stats(user_id, stat_month DESC);

CREATE TABLE user_activity_yearly_stats (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  activity_id UUID NOT NULL REFERENCES activities(id) ON DELETE RESTRICT,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  stat_year SMALLINT NOT NULL,
  required_days INTEGER NOT NULL DEFAULT 0,
  completed_days INTEGER NOT NULL DEFAULT 0,
  submission_count INTEGER NOT NULL DEFAULT 0,
  on_time_days INTEGER NOT NULL DEFAULT 0,
  makeup_completed_days INTEGER NOT NULL DEFAULT 0,
  leaderboard_completed_days INTEGER NOT NULL DEFAULT 0,
  active_months INTEGER NOT NULL DEFAULT 0,
  max_streak INTEGER NOT NULL DEFAULT 0,
  completion_rate NUMERIC(7,4) NOT NULL DEFAULT 0,
  metric_version SMALLINT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT yearly_stats_key UNIQUE (activity_id, user_id, stat_year),
  CONSTRAINT yearly_stats_nonnegative CHECK (required_days >= 0 AND completed_days >= 0 AND submission_count >= 0 AND on_time_days >= 0 AND makeup_completed_days >= 0 AND leaderboard_completed_days >= 0 AND active_months BETWEEN 0 AND 12 AND max_streak >= 0),
  CONSTRAINT yearly_stats_rate CHECK (completion_rate BETWEEN 0 AND 1),
  CONSTRAINT yearly_stats_version CHECK (metric_version > 0)
);
CREATE INDEX yearly_stats_rank_idx ON user_activity_yearly_stats(activity_id, stat_year, completed_days DESC, completion_rate DESC, max_streak DESC);
CREATE INDEX yearly_stats_user_year_idx ON user_activity_yearly_stats(user_id, stat_year DESC);

CREATE TABLE user_global_stats (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
  total_completed_days INTEGER NOT NULL DEFAULT 0,
  total_submissions INTEGER NOT NULL DEFAULT 0,
  current_streak INTEGER NOT NULL DEFAULT 0,
  max_streak INTEGER NOT NULL DEFAULT 0,
  first_checkin_date DATE,
  last_checkin_date DATE,
  metric_version SMALLINT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT global_stats_nonnegative CHECK (total_completed_days >= 0 AND total_submissions >= 0 AND current_streak >= 0 AND max_streak >= 0),
  CONSTRAINT global_stats_date_order CHECK (first_checkin_date IS NULL OR last_checkin_date IS NULL OR first_checkin_date <= last_checkin_date),
  CONSTRAINT global_stats_version CHECK (metric_version > 0)
);
