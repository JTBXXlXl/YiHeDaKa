CREATE TABLE "completion_leaderboard_daily" (
  "scope_type" VARCHAR(12) NOT NULL,
  "scope_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "business_date" DATE NOT NULL,
  "metric_version" SMALLINT NOT NULL DEFAULT 2,
  "required" BOOLEAN NOT NULL DEFAULT false,
  "completed" BOOLEAN NOT NULL DEFAULT false,
  "leaderboard_eligible" BOOLEAN NOT NULL DEFAULT false,
  "streak_eligible" BOOLEAN NOT NULL DEFAULT false,
  "leaderboard_submission_count" INTEGER NOT NULL DEFAULT 0,
  "source_updated_at" TIMESTAMPTZ(3) NOT NULL,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "completion_leaderboard_daily_pkey" PRIMARY KEY ("scope_type", "scope_id", "user_id", "business_date", "metric_version"),
  CONSTRAINT "completion_leaderboard_daily_version_check" CHECK ("metric_version" = 2)
);
CREATE INDEX "completion_leaderboard_daily_scope_type_scope_id_business_date_idx" ON "completion_leaderboard_daily"("scope_type", "scope_id", "business_date");
