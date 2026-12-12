ALTER TABLE user_activity_daily_stats
  ADD COLUMN completion_source VARCHAR(12) NOT NULL DEFAULT 'NONE',
  ADD COLUMN metric_version SMALLINT NOT NULL DEFAULT 1,
  ADD CONSTRAINT daily_fact_source_check CHECK (completion_source IN ('NONE', 'NORMAL', 'MAKEUP')),
  ADD CONSTRAINT daily_fact_version_check CHECK (metric_version > 0),
  ADD CONSTRAINT daily_fact_streak_check CHECK (current_streak >= 0);

UPDATE user_activity_daily_stats daily
SET completion_source = CASE
  WHEN daily.valid_submission_count = 0 THEN 'NONE'
  WHEN EXISTS (
    SELECT 1 FROM checkin_submissions submission
    LEFT JOIN makeup_records makeup ON makeup.submission_id = submission.id
    WHERE submission.activity_id = daily.activity_id AND submission.user_id = daily.user_id
      AND submission.target_date = daily.stat_date AND submission.status = 'VALID'::"SubmissionStatus"
      AND makeup.id IS NULL
  ) THEN 'NORMAL' ELSE 'MAKEUP' END;

CREATE INDEX daily_fact_activity_date_idx ON user_activity_daily_stats(activity_id, stat_date, user_id);
