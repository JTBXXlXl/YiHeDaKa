DROP TRIGGER IF EXISTS signin_records_activity_gate ON signin_records;
DROP FUNCTION IF EXISTS enforce_signin_record_activity();
DROP TABLE IF EXISTS signin_records;
DROP TABLE IF EXISTS checkin_sessions;
DROP TYPE IF EXISTS "CheckinSessionStatus";
