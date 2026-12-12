DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "export_jobs" LIMIT 1) THEN
    RAISE EXCEPTION 'export_jobs is not empty; back up and use a forward migration';
  END IF;
END $$;
DROP TABLE IF EXISTS "export_jobs";
DROP TYPE IF EXISTS "ExportStatus";
