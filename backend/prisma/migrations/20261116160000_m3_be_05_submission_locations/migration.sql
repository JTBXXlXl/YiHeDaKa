CREATE TYPE "LocationSource" AS ENUM ('CHOOSE_LOCATION', 'CURRENT_LOCATION');

CREATE TABLE submission_locations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_version_id UUID NOT NULL UNIQUE,
  latitude NUMERIC(10,7) NOT NULL,
  longitude NUMERIC(10,7) NOT NULL,
  name VARCHAR(200),
  address VARCHAR(500),
  source "LocationSource" NOT NULL,
  accuracy_meters NUMERIC(10,2),
  captured_at TIMESTAMPTZ(3) NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT submission_locations_latitude_check CHECK (latitude BETWEEN -90 AND 90),
  CONSTRAINT submission_locations_longitude_check CHECK (longitude BETWEEN -180 AND 180),
  CONSTRAINT submission_locations_accuracy_check CHECK (accuracy_meters IS NULL OR accuracy_meters >= 0)
);

-- The submission_versions table arrives in M4-BE-01. Until its FK is installed,
-- block writes so no orphan location can be stored.
CREATE FUNCTION block_unbound_submission_location() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'submission_locations writes require M4-BE-01 submission_versions FK';
END;
$$;
CREATE TRIGGER submission_locations_binding_gate
BEFORE INSERT OR UPDATE ON submission_locations
FOR EACH ROW EXECUTE FUNCTION block_unbound_submission_location();
