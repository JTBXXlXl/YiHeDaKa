CREATE TABLE "summary_presets" (
  "id" UUID NOT NULL,
  "owner_id" UUID NOT NULL,
  "scope_type" VARCHAR(16) NOT NULL,
  "scope_id" UUID NOT NULL,
  "name" VARCHAR(80) NOT NULL,
  "dimension" VARCHAR(16) NOT NULL,
  "fields" JSONB NOT NULL,
  "filters" JSONB NOT NULL,
  "sorts" JSONB,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "summary_presets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "summary_presets_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "summary_presets_scope_type_check" CHECK ("scope_type" IN ('ACTIVITY', 'GROUP')),
  CONSTRAINT "summary_presets_dimension_check" CHECK ("dimension" IN ('MEMBER', 'DATE', 'ACTIVITY')),
  CONSTRAINT "summary_presets_fields_array_check" CHECK (jsonb_typeof("fields") = 'array'),
  CONSTRAINT "summary_presets_filters_object_check" CHECK (jsonb_typeof("filters") = 'object')
);
CREATE UNIQUE INDEX "summary_presets_owner_id_scope_type_scope_id_name_key" ON "summary_presets"("owner_id", "scope_type", "scope_id", "name");
CREATE INDEX "summary_presets_owner_id_created_at_id_idx" ON "summary_presets"("owner_id", "created_at" DESC, "id");
CREATE INDEX "summary_presets_scope_type_scope_id_idx" ON "summary_presets"("scope_type", "scope_id");
