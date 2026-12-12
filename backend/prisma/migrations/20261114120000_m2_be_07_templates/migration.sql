CREATE TYPE "TemplateScope" AS ENUM ('OFFICIAL', 'PERSONAL', 'GROUP');
CREATE TYPE "TemplateStatus" AS ENUM ('DRAFT', 'ACTIVE', 'ARCHIVED');
CREATE TYPE "TemplateCategoryStatus" AS ENUM ('ACTIVE', 'INACTIVE');
CREATE TABLE "template_categories" (
  "id" UUID NOT NULL, "code" VARCHAR(32) NOT NULL, "name" VARCHAR(60) NOT NULL,
  "display_order" INTEGER NOT NULL DEFAULT 0, "status" "TemplateCategoryStatus" NOT NULL DEFAULT 'ACTIVE',
  CONSTRAINT "template_categories_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "template_categories_code_key" ON "template_categories"("code");
CREATE INDEX "template_categories_status_display_order_idx" ON "template_categories"("status", "display_order");
CREATE TABLE "activity_templates" (
  "id" UUID NOT NULL, "scope" "TemplateScope" NOT NULL, "activity_type" "ActivityType" NOT NULL,
  "owner_user_id" UUID, "owner_group_id" UUID, "created_by_user_id" UUID,
  "creation_key" VARCHAR(80), "creation_hash" CHAR(64), "category_id" UUID NOT NULL,
  "name" VARCHAR(100) NOT NULL, "description" VARCHAR(500), "title_template" VARCHAR(100) NOT NULL,
  "rule_snapshot" JSONB NOT NULL, "cover_file_id" UUID, "status" "TemplateStatus" NOT NULL DEFAULT 'ACTIVE',
  "version" INTEGER NOT NULL DEFAULT 1, "usage_count" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "activity_templates_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "activity_templates_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "activity_templates_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "activity_templates_owner_group_id_fkey" FOREIGN KEY ("owner_group_id") REFERENCES "groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "activity_templates_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "template_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "activity_templates_scope_owner_check" CHECK (("scope"='OFFICIAL' AND "owner_user_id" IS NULL AND "owner_group_id" IS NULL) OR ("scope"='PERSONAL' AND "owner_user_id" IS NOT NULL AND "owner_group_id" IS NULL) OR ("scope"='GROUP' AND "owner_user_id" IS NULL AND "owner_group_id" IS NOT NULL)),
  CONSTRAINT "activity_templates_counts_check" CHECK ("version" >= 1 AND "usage_count" >= 0),
  CONSTRAINT "activity_templates_rule_snapshot_object_check" CHECK (jsonb_typeof("rule_snapshot")='object'),
  CONSTRAINT "activity_templates_create_key_check" CHECK (("created_by_user_id" IS NULL AND "creation_key" IS NULL AND "creation_hash" IS NULL) OR ("created_by_user_id" IS NOT NULL AND "creation_key" IS NOT NULL AND "creation_hash" IS NOT NULL))
);
CREATE UNIQUE INDEX "activity_templates_created_by_user_id_creation_key_key" ON "activity_templates"("created_by_user_id", "creation_key");
CREATE INDEX "activity_templates_scope_status_category_id_created_at_idx" ON "activity_templates"("scope", "status", "category_id", "created_at");
CREATE INDEX "activity_templates_owner_user_id_status_created_at_idx" ON "activity_templates"("owner_user_id", "status", "created_at");
CREATE INDEX "activity_templates_owner_group_id_status_created_at_idx" ON "activity_templates"("owner_group_id", "status", "created_at");
ALTER TABLE "activities" ADD COLUMN "source_template_id" UUID, ADD COLUMN "source_template_version" INTEGER, ADD COLUMN "source_template_request_hash" CHAR(64);
ALTER TABLE "activities" ADD CONSTRAINT "activities_source_template_id_fkey" FOREIGN KEY ("source_template_id") REFERENCES "activity_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "activities" ADD CONSTRAINT "activities_template_version_check" CHECK (("source_template_id" IS NULL AND "source_template_version" IS NULL AND "source_template_request_hash" IS NULL) OR ("source_template_id" IS NOT NULL AND "source_template_version" >= 1 AND "source_template_request_hash" IS NOT NULL));
CREATE INDEX "activities_source_template_id_created_at_idx" ON "activities"("source_template_id", "created_at");
INSERT INTO "template_categories" ("id","code","name","display_order") VALUES
('00000000-0000-4000-8000-000000000101','READING','阅读学习',10),
('00000000-0000-4000-8000-000000000102','FITNESS','运动习惯',20),
('00000000-0000-4000-8000-000000000103','GENERAL','通用',30);
