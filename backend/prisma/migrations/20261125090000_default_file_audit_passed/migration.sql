ALTER TABLE "files" ALTER COLUMN "audit_status" SET DEFAULT 'PASSED';

-- Only release existing objects that upload completion already sealed.
UPDATE "files"
SET "audit_status" = 'PASSED', "updated_at" = CURRENT_TIMESTAMP
WHERE "audit_status" = 'PENDING'
  AND "status" IN ('UPLOADED', 'BOUND')
  AND "deleted_at" IS NULL
  AND "object_key" LIKE 'sealed/%';
