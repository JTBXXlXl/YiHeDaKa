-- Existing plans may have changed task membership before rule snapshots existed.
-- Treat their imported current snapshot as effective from this migration, not plan creation.
WITH corrected AS (
  UPDATE "plans" SET "rule_effective_at" = CURRENT_TIMESTAMP
  WHERE "rule_version" = 1 AND "rule_effective_at" = "created_at" AND "status" <> 'DRAFT'::"PlanStatus"
  RETURNING "id", "rule_effective_at"
)
UPDATE "plan_rule_versions" v SET "effective_at" = c."rule_effective_at"
FROM corrected c WHERE v."plan_id" = c."id" AND v."version" = 1;
