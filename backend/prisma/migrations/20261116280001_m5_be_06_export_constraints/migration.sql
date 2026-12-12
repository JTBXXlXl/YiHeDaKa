ALTER TABLE "export_jobs"
  ADD CONSTRAINT "export_jobs_scope_check" CHECK ("scope_type" IN ('ACTIVITY')),
  ADD CONSTRAINT "export_jobs_type_check" CHECK ("export_type" IN ('MEMBER', 'DATE')),
  ADD CONSTRAINT "export_jobs_masking_check" CHECK ("masking_policy" IN ('NONE', 'MASKED_PHONE')),
  ADD CONSTRAINT "export_jobs_fields_check" CHECK (jsonb_typeof("fields") = 'array'),
  ADD CONSTRAINT "export_jobs_filters_check" CHECK (jsonb_typeof("filters") = 'object');
