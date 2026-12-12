DROP TABLE IF EXISTS "plan_task_changes";
ALTER TABLE "activities" DROP CONSTRAINT IF EXISTS "activities_plan_binding_check", DROP CONSTRAINT IF EXISTS "activities_group_plan_fkey", DROP CONSTRAINT IF EXISTS "activities_plan_id_fkey";
DROP INDEX IF EXISTS "activities_plan_id_status_created_at_idx";
ALTER TABLE "activities" DROP COLUMN IF EXISTS "required_in_plan", DROP COLUMN IF EXISTS "plan_id";
DROP TABLE IF EXISTS "plans";
DROP TYPE IF EXISTS "PlanStatus";
