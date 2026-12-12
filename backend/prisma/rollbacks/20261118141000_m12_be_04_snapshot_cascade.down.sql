ALTER TABLE "activity_rule_versions" DROP CONSTRAINT "activity_rule_versions_activity_id_fkey";
ALTER TABLE "activity_rule_versions" ADD CONSTRAINT "activity_rule_versions_activity_id_fkey" FOREIGN KEY ("activity_id") REFERENCES "activities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "plan_rule_versions" DROP CONSTRAINT "plan_rule_versions_plan_id_fkey";
ALTER TABLE "plan_rule_versions" ADD CONSTRAINT "plan_rule_versions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
