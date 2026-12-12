ALTER TABLE "export_jobs" DROP CONSTRAINT "export_jobs_type_check";
ALTER TABLE "export_jobs" DROP CONSTRAINT "export_jobs_scope_type_check";
ALTER TABLE "export_jobs"
  ADD CONSTRAINT "export_jobs_type_check" CHECK ("export_type" IN ('MEMBER','DATE','ACTIVITY','RECORD','GROUP_COMPLETION')),
  ADD CONSTRAINT "export_jobs_scope_type_check" CHECK (
    ("scope_type"='GROUP' AND "export_type" IN ('ACTIVITY','GROUP_COMPLETION')) OR
    ("scope_type"='ACTIVITY' AND "export_type" IN ('MEMBER','DATE','RECORD'))
  );
