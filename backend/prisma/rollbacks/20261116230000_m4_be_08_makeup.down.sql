DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM makeup_records) OR EXISTS (SELECT 1 FROM makeup_requests) THEN
    RAISE EXCEPTION 'makeup rows exist; use forward repair or backup restore';
  END IF;
END $$;
DROP TRIGGER IF EXISTS makeup_record_binding_gate ON makeup_records;
DROP FUNCTION IF EXISTS enforce_makeup_record_binding();
DROP TABLE IF EXISTS makeup_records;
DROP TABLE IF EXISTS makeup_requests;
DROP TABLE IF EXISTS makeup_rules;
DROP TYPE IF EXISTS "MakeupRequestStatus";
