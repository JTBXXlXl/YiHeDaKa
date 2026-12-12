CREATE TABLE user_activity_daily_stats (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  activity_id UUID NOT NULL REFERENCES activities(id) ON DELETE RESTRICT,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  stat_date DATE NOT NULL,
  required BOOLEAN NOT NULL DEFAULT FALSE,
  completed BOOLEAN NOT NULL DEFAULT FALSE,
  valid_submission_count INTEGER NOT NULL DEFAULT 0,
  first_submitted_at TIMESTAMPTZ(3),
  last_submitted_at TIMESTAMPTZ(3),
  on_time BOOLEAN NOT NULL DEFAULT FALSE,
  current_streak INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT user_activity_daily_stats_key UNIQUE (activity_id, user_id, stat_date),
  CONSTRAINT user_activity_daily_stats_count_check CHECK (valid_submission_count >= 0),
  CONSTRAINT user_activity_daily_stats_completed_check CHECK (completed = (valid_submission_count > 0))
);
CREATE INDEX user_activity_daily_stats_user_date_idx ON user_activity_daily_stats(user_id, stat_date DESC);

INSERT INTO user_activity_daily_stats
  (activity_id, user_id, stat_date, required, completed, valid_submission_count,
   first_submitted_at, last_submitted_at)
SELECT activity_id, user_id, target_date, TRUE, TRUE, COUNT(*)::integer,
       MIN(submitted_at), MAX(submitted_at)
FROM checkin_submissions
WHERE status = 'VALID'::"SubmissionStatus"
GROUP BY activity_id, user_id, target_date;
