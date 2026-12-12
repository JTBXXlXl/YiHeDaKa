ALTER TABLE "export_jobs"
  DROP CONSTRAINT IF EXISTS "export_jobs_scope_check",
  DROP CONSTRAINT IF EXISTS "export_jobs_type_check",
  DROP CONSTRAINT IF EXISTS "export_jobs_masking_check",
  DROP CONSTRAINT IF EXISTS "export_jobs_fields_check",
  DROP CONSTRAINT IF EXISTS "export_jobs_filters_check";
