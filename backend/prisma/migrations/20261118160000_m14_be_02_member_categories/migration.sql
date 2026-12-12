CREATE TABLE "group_member_categories" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "group_id" UUID NOT NULL,
  "name" VARCHAR(40) NOT NULL,
  "created_by" UUID NOT NULL,
  "deleted_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "group_member_categories_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "group_member_categories_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "group_member_categories_active_name_key"
  ON "group_member_categories"("group_id", "name") WHERE "deleted_at" IS NULL;
CREATE INDEX "group_member_categories_group_id_deleted_at_name_idx"
  ON "group_member_categories"("group_id", "deleted_at", "name");

CREATE TABLE "group_member_category_assignments" (
  "category_id" UUID NOT NULL,
  "member_id" UUID NOT NULL,
  "assigned_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "group_member_category_assignments_pkey" PRIMARY KEY ("category_id", "member_id"),
  CONSTRAINT "group_member_category_assignments_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "group_member_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "group_member_category_assignments_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "group_members"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "group_member_category_assignments_member_id_idx"
  ON "group_member_category_assignments"("member_id");
