ALTER TABLE "export_jobs" DROP CONSTRAINT "export_jobs_scope_check";
ALTER TABLE "export_jobs" DROP CONSTRAINT "export_jobs_type_check";
ALTER TABLE "export_jobs"
  ADD CONSTRAINT "export_jobs_scope_check" CHECK ("scope_type" IN ('ACTIVITY', 'GROUP')),
  ADD CONSTRAINT "export_jobs_type_check" CHECK ("export_type" IN ('MEMBER', 'DATE', 'ACTIVITY', 'RECORD')),
  ADD CONSTRAINT "export_jobs_scope_type_check" CHECK (
    ("scope_type" = 'GROUP' AND "export_type" = 'ACTIVITY') OR
    ("scope_type" = 'ACTIVITY' AND "export_type" IN ('MEMBER', 'DATE', 'RECORD'))
  );
