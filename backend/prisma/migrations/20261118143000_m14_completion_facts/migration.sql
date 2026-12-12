ALTER TABLE "plan_rule_versions" ADD COLUMN "effective_business_date" DATE;
ALTER TABLE "activity_rule_versions" ADD COLUMN "effective_business_date" DATE;
UPDATE "plan_rule_versions" SET "effective_business_date" = ("effective_at" AT TIME ZONE COALESCE("snapshot"->>'timezone', 'Asia/Shanghai'))::date;
UPDATE "activity_rule_versions" SET "effective_business_date" = ("effective_at" AT TIME ZONE COALESCE("snapshot"->>'timezone', 'Asia/Shanghai'))::date;
CREATE INDEX "plan_rule_versions_plan_id_effective_business_date_idx" ON "plan_rule_versions"("plan_id", "effective_business_date" DESC);
CREATE INDEX "activity_rule_versions_activity_id_effective_business_date_idx" ON "activity_rule_versions"("activity_id", "effective_business_date" DESC);

CREATE TABLE "completion_facts" (
  "scope_type" VARCHAR(12) NOT NULL,
  "scope_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "business_date" DATE NOT NULL,
  "metric_version" SMALLINT NOT NULL DEFAULT 2,
  "required" BOOLEAN NOT NULL DEFAULT false,
  "completed" BOOLEAN NOT NULL DEFAULT false,
  "leaderboard_eligible" BOOLEAN NOT NULL DEFAULT false,
  "streak_eligible" BOOLEAN NOT NULL DEFAULT false,
  "valid_submission_count" INTEGER NOT NULL DEFAULT 0,
  "leaderboard_submission_count" INTEGER NOT NULL DEFAULT 0,
  "rule_version" INTEGER,
  "required_task_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
  "completed_task_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "completion_facts_pkey" PRIMARY KEY ("scope_type", "scope_id", "user_id", "business_date", "metric_version"),
  CONSTRAINT "completion_facts_metric_version_check" CHECK ("metric_version" = 2),
  CONSTRAINT "completion_facts_count_check" CHECK ("valid_submission_count" >= 0 AND "leaderboard_submission_count" >= 0)
);
CREATE INDEX "completion_facts_user_id_business_date_idx" ON "completion_facts"("user_id", "business_date" DESC);
CREATE INDEX "completion_facts_scope_type_scope_id_business_date_completed_idx" ON "completion_facts"("scope_type", "scope_id", "business_date", "completed");
ALTER TABLE "completion_facts" ADD CONSTRAINT "completion_facts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "group_completion_rules" (
  "group_id" UUID NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "timezone" VARCHAR(64) NOT NULL,
  "task_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
  "version" INTEGER NOT NULL DEFAULT 1,
  "effective_business_date" DATE NOT NULL,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "group_completion_rules_pkey" PRIMARY KEY ("group_id")
);
ALTER TABLE "group_completion_rules" ADD CONSTRAINT "group_completion_rules_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "group_completion_rule_versions" (
  "id" UUID NOT NULL,
  "group_id" UUID NOT NULL,
  "version" INTEGER NOT NULL,
  "enabled" BOOLEAN NOT NULL,
  "timezone" VARCHAR(64) NOT NULL,
  "task_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
  "effective_business_date" DATE NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "group_completion_rule_versions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "group_completion_rule_versions_group_id_version_key" ON "group_completion_rule_versions"("group_id", "version");
CREATE INDEX "group_completion_rule_versions_group_id_effective_business_date_idx" ON "group_completion_rule_versions"("group_id", "effective_business_date" DESC);
ALTER TABLE "group_completion_rule_versions" ADD CONSTRAINT "group_completion_rule_versions_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
