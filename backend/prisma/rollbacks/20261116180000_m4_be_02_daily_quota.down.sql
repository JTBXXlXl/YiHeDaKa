-- The row is a rebuildable projection of checkin_submissions. This removes
-- quota enforcement until the migration is re-applied, so use maintenance mode.
DROP TABLE IF EXISTS user_activity_daily_stats;
