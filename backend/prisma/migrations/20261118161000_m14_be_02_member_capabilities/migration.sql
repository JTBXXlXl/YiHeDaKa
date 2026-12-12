CREATE TABLE "group_member_capability_grants" (
  "member_id" UUID NOT NULL,
  "capability" VARCHAR(40) NOT NULL,
  "granted_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "group_member_capability_grants_pkey" PRIMARY KEY ("member_id", "capability"),
  CONSTRAINT "group_member_capability_grants_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "group_members"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "group_member_capability_grants_capability_check" CHECK ("capability" IN ('MANAGE_MEMBERS', 'MANAGE_CATEGORIES'))
);
