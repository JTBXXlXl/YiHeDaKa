DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "export_jobs" WHERE "scope_type" = 'GROUP' OR "export_type" = 'RECORD' LIMIT 1) THEN
    RAISE EXCEPTION 'GROUP/RECORD exports exist; back up and use a forward migration';
  END IF;
END $$;
ALTER TABLE "export_jobs" DROP CONSTRAINT "export_jobs_scope_type_check";
ALTER TABLE "export_jobs" DROP CONSTRAINT "export_jobs_scope_check";
ALTER TABLE "export_jobs" DROP CONSTRAINT "export_jobs_type_check";
ALTER TABLE "export_jobs"
  ADD CONSTRAINT "export_jobs_scope_check" CHECK ("scope_type" IN ('ACTIVITY')),
  ADD CONSTRAINT "export_jobs_type_check" CHECK ("export_type" IN ('MEMBER', 'DATE'));
