CREATE TYPE "GroupManagementAction" AS ENUM ('MEMBER_REMOVED', 'ADMIN_GRANTED', 'ADMIN_REVOKED', 'MEMBER_DISABLED', 'MEMBER_ENABLED', 'MEMBER_AUTO_ENABLED', 'MEMBER_LEFT', 'OWNER_TRANSFERRED', 'GROUP_DISSOLVED');

ALTER TABLE "group_members" ADD COLUMN "disabled_until" TIMESTAMPTZ(3);

CREATE TABLE "group_management_logs" (
    "id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "actor_id" UUID,
    "target_user_id" UUID,
    "action" "GroupManagementAction" NOT NULL,
    "reason" VARCHAR(500),
    "before_state" JSONB,
    "after_state" JSONB,
    "request_id" VARCHAR(80) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "group_management_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "group_management_logs_group_id_created_at_id_idx" ON "group_management_logs"("group_id", "created_at" DESC, "id" DESC);
CREATE INDEX "group_management_logs_actor_id_created_at_idx" ON "group_management_logs"("actor_id", "created_at" DESC);
CREATE INDEX "group_members_group_id_status_disabled_until_idx" ON "group_members"("group_id", "status", "disabled_until");
CREATE UNIQUE INDEX "group_members_one_active_owner" ON "group_members"("group_id") WHERE "role" = 'OWNER' AND "status" = 'ACTIVE';

ALTER TABLE "group_management_logs" ADD CONSTRAINT "group_management_logs_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "group_management_logs" ADD CONSTRAINT "group_management_logs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
