CREATE TYPE "PlanStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ENDED', 'ARCHIVED');

CREATE TABLE "plans" (
  "id" UUID PRIMARY KEY,
  "group_id" UUID NOT NULL REFERENCES "groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "creator_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "creation_key" VARCHAR(80) NOT NULL,
  "creation_hash" CHAR(64) NOT NULL,
  "name" VARCHAR(60) NOT NULL,
  "goal" VARCHAR(500),
  "timezone" VARCHAR(64) NOT NULL DEFAULT 'Asia/Shanghai',
  "start_date" DATE NOT NULL,
  "end_date" DATE,
  "status" "PlanStatus" NOT NULL DEFAULT 'DRAFT',
  "published_at" TIMESTAMPTZ(3),
  "ended_at" TIMESTAMPTZ(3),
  "archived_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "plans_date_order_check" CHECK ("end_date" IS NULL OR "end_date" >= "start_date")
);
CREATE UNIQUE INDEX "plans_creator_id_creation_key_key" ON "plans"("creator_id", "creation_key");
CREATE UNIQUE INDEX "plans_group_id_id_key" ON "plans"("group_id", "id");
CREATE INDEX "plans_group_id_status_created_at_id_idx" ON "plans"("group_id", "status", "created_at" DESC, "id" DESC);

ALTER TABLE "activities" ADD COLUMN "plan_id" UUID, ADD COLUMN "required_in_plan" BOOLEAN;
ALTER TABLE "activities" ADD CONSTRAINT "activities_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "activities" ADD CONSTRAINT "activities_group_plan_fkey" FOREIGN KEY ("group_id", "plan_id") REFERENCES "plans"("group_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "activities" ADD CONSTRAINT "activities_plan_binding_check" CHECK (("plan_id" IS NULL AND "required_in_plan" IS NULL) OR ("plan_id" IS NOT NULL AND "required_in_plan" IS NOT NULL AND "group_id" IS NOT NULL AND "type" = 'CHECKIN'::"ActivityType"));
CREATE INDEX "activities_plan_id_status_created_at_idx" ON "activities"("plan_id", "status", "created_at");

CREATE TABLE "plan_task_changes" (
  "id" UUID PRIMARY KEY,
  "activity_id" UUID NOT NULL,
  "from_plan_id" UUID,
  "to_plan_id" UUID,
  "from_required" BOOLEAN,
  "to_required" BOOLEAN,
  "actor_id" UUID NOT NULL,
  "request_id" VARCHAR(80) NOT NULL,
  "effective_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "plan_task_changes_activity_id_effective_at_id_idx" ON "plan_task_changes"("activity_id", "effective_at" DESC, "id" DESC);
