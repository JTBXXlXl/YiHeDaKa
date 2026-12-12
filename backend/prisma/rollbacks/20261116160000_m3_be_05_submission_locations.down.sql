DROP TRIGGER IF EXISTS submission_locations_binding_gate ON submission_locations;
DROP FUNCTION IF EXISTS block_unbound_submission_location();
DROP TABLE IF EXISTS submission_locations;
DROP TYPE IF EXISTS "LocationSource";
