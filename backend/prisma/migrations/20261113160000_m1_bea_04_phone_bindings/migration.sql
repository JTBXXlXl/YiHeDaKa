CREATE TYPE "PhoneBindingStatus" AS ENUM ('ACTIVE', 'REPLACED', 'UNBOUND');
CREATE TYPE "PhoneBindingSource" AS ENUM ('WECHAT_DYNAMIC_CODE');

CREATE TABLE "wechat_phone_codes" (
    "code_hash" CHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "wechat_phone_codes_pkey" PRIMARY KEY ("code_hash")
);

CREATE TABLE "user_phone_bindings" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "country_code" VARCHAR(8) NOT NULL,
    "phone_ciphertext" TEXT NOT NULL,
    "phone_hash" CHAR(64) NOT NULL,
    "phone_masked" VARCHAR(32) NOT NULL,
    "source" "PhoneBindingSource" NOT NULL,
    "status" "PhoneBindingStatus" NOT NULL DEFAULT 'ACTIVE',
    "bound_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "unbound_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "user_phone_bindings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "phone_binding_audit_logs" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "action" VARCHAR(32) NOT NULL,
    "old_phone_masked" VARCHAR(32),
    "new_phone_masked" VARCHAR(32),
    "reason" VARCHAR(500),
    "request_id" VARCHAR(80) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "phone_binding_audit_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "user_phone_bindings_user_id_status_idx" ON "user_phone_bindings"("user_id", "status");
CREATE INDEX "user_phone_bindings_phone_hash_status_idx" ON "user_phone_bindings"("phone_hash", "status");
CREATE UNIQUE INDEX "user_phone_bindings_one_active_per_user" ON "user_phone_bindings"("user_id") WHERE "status" = 'ACTIVE';
CREATE UNIQUE INDEX "user_phone_bindings_one_active_per_phone" ON "user_phone_bindings"("phone_hash") WHERE "status" = 'ACTIVE';
CREATE INDEX "phone_binding_audit_logs_user_id_created_at_idx" ON "phone_binding_audit_logs"("user_id", "created_at" DESC);
CREATE INDEX "phone_binding_audit_logs_request_id_idx" ON "phone_binding_audit_logs"("request_id");

ALTER TABLE "user_phone_bindings" ADD CONSTRAINT "user_phone_bindings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "phone_binding_audit_logs" ADD CONSTRAINT "phone_binding_audit_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
