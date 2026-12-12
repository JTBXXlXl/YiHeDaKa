-- Rollback M8-BE-03. Run only after deploying code that no longer writes ACCOUNT_DELETION
-- or null coordinates, and after backfilling any null lat/lon if re-tightening NOT NULL.
-- Postgres cannot easily remove an enum value; leave ACCOUNT_DELETION in place unless rebuilt.

UPDATE "submission_locations"
SET "latitude" = 0, "longitude" = 0
WHERE "latitude" IS NULL OR "longitude" IS NULL;

ALTER TABLE "submission_locations" ALTER COLUMN "latitude" SET NOT NULL;
ALTER TABLE "submission_locations" ALTER COLUMN "longitude" SET NOT NULL;

ALTER TABLE "users" DROP COLUMN IF EXISTS "deleted_at";
