DROP TABLE IF EXISTS "plan_rule_versions";
ALTER TABLE "plans" DROP COLUMN IF EXISTS "rule_effective_at", DROP COLUMN IF EXISTS "rule_version";
DROP TABLE IF EXISTS "activity_rule_versions";
ALTER TABLE "activity_rules" DROP COLUMN IF EXISTS "effective_at";
ALTER TABLE "activities" DROP CONSTRAINT IF EXISTS "activities_target_checkin_days_check";
ALTER TABLE "activities" DROP COLUMN IF EXISTS "target_checkin_days";
