ALTER TABLE "activities" ADD COLUMN "target_checkin_days" SMALLINT;
ALTER TABLE "activities" ADD CONSTRAINT "activities_target_checkin_days_check" CHECK ("target_checkin_days" BETWEEN 1 AND 366);
ALTER TABLE "activity_rules" ADD COLUMN "effective_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
UPDATE "activity_rules" SET "effective_at" = "created_at";

CREATE TABLE "activity_rule_versions" (
  "id" UUID PRIMARY KEY,
  "activity_id" UUID NOT NULL REFERENCES "activities"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "version" INTEGER NOT NULL,
  "effective_at" TIMESTAMPTZ(3) NOT NULL,
  "snapshot" JSONB NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "activity_rule_versions_activity_id_version_key" ON "activity_rule_versions"("activity_id", "version");
CREATE INDEX "activity_rule_versions_activity_id_effective_at_idx" ON "activity_rule_versions"("activity_id", "effective_at" DESC);
INSERT INTO "activity_rule_versions" ("id", "activity_id", "version", "effective_at", "snapshot")
SELECT gen_random_uuid(), r."activity_id", r."version", r."effective_at",
  jsonb_build_object('timezone', a."timezone", 'startAt', a."start_at", 'endAt', a."end_at", 'targetCheckinDays', a."target_checkin_days", 'frequencyType', r."frequency_type", 'weekdays', r."weekdays", 'customDates', r."custom_dates", 'dailyStartTime', r."daily_start_time", 'dailyEndTime', r."daily_end_time", 'dailySubmissionLimit', r."daily_submission_limit", 'contentRule', r."content_rule", 'allowViewOthers', r."allow_view_others")
FROM "activity_rules" r JOIN "activities" a ON a."id" = r."activity_id";

ALTER TABLE "plans" ADD COLUMN "rule_version" INTEGER NOT NULL DEFAULT 1, ADD COLUMN "rule_effective_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
UPDATE "plans" SET "rule_effective_at" = "created_at";
CREATE TABLE "plan_rule_versions" (
  "id" UUID PRIMARY KEY,
  "plan_id" UUID NOT NULL REFERENCES "plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "version" INTEGER NOT NULL,
  "effective_at" TIMESTAMPTZ(3) NOT NULL,
  "snapshot" JSONB NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "plan_rule_versions_plan_id_version_key" ON "plan_rule_versions"("plan_id", "version");
CREATE INDEX "plan_rule_versions_plan_id_effective_at_idx" ON "plan_rule_versions"("plan_id", "effective_at" DESC);
INSERT INTO "plan_rule_versions" ("id", "plan_id", "version", "effective_at", "snapshot")
SELECT gen_random_uuid(), p."id", 1, p."rule_effective_at",
  jsonb_build_object('timezone', p."timezone", 'startDate', p."start_date", 'endDate', p."end_date", 'tasks', COALESCE((SELECT jsonb_agg(jsonb_build_object('activityId', a."id", 'requiredInPlan', a."required_in_plan") ORDER BY a."id") FROM "activities" a WHERE a."plan_id" = p."id"), '[]'::jsonb))
FROM "plans" p;
