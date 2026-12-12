-- M8-BE-03: account deletion tombstone + scrubbable location coords + file reason
ALTER TYPE "FileDeletionReason" ADD VALUE IF NOT EXISTS 'ACCOUNT_DELETION';

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMPTZ(3);

ALTER TABLE "submission_locations" ALTER COLUMN "latitude" DROP NOT NULL;
ALTER TABLE "submission_locations" ALTER COLUMN "longitude" DROP NOT NULL;
