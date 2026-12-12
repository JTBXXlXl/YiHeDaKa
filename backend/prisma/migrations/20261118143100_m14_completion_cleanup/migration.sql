ALTER TABLE "completion_facts" DROP CONSTRAINT "completion_facts_user_id_fkey";
ALTER TABLE "completion_facts" ADD CONSTRAINT "completion_facts_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "group_completion_rules" DROP CONSTRAINT "group_completion_rules_group_id_fkey";
ALTER TABLE "group_completion_rules" ADD CONSTRAINT "group_completion_rules_group_id_fkey"
  FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "group_completion_rule_versions" DROP CONSTRAINT "group_completion_rule_versions_group_id_fkey";
ALTER TABLE "group_completion_rule_versions" ADD CONSTRAINT "group_completion_rule_versions_group_id_fkey"
  FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;
