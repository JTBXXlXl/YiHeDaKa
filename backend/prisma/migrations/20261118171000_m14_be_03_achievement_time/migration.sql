ALTER TABLE "completion_facts"
  ADD COLUMN "last_eligible_submission_at" TIMESTAMPTZ(3),
  ADD COLUMN "daily_completed_at" TIMESTAMPTZ(3);
ALTER TABLE "completion_leaderboard_daily"
  ADD COLUMN "last_eligible_submission_at" TIMESTAMPTZ(3),
  ADD COLUMN "daily_completed_at" TIMESTAMPTZ(3);
