-- CreateEnum
CREATE TYPE "InviteTargetType" AS ENUM ('GROUP', 'ACTIVITY');

-- CreateEnum
CREATE TYPE "InviteJoinStatus" AS ENUM ('ACTIVE', 'PENDING', 'REJECTED');

-- CreateTable
CREATE TABLE "invites" (
    "id" UUID NOT NULL,
    "code_hash" CHAR(64) NOT NULL,
    "target_type" "InviteTargetType" NOT NULL,
    "group_id" UUID,
    "activity_id" UUID,
    "inviter_id" UUID NOT NULL,
    "target_user_id" UUID,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "max_uses" INTEGER,
    "used_count" INTEGER NOT NULL DEFAULT 0,
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invite_claims" (
    "id" UUID NOT NULL,
    "invite_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "status" "InviteJoinStatus" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invite_claims_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "invites_code_hash_key" ON "invites"("code_hash");

-- CreateIndex
CREATE INDEX "invites_inviter_id_created_at_idx" ON "invites"("inviter_id", "created_at");

-- CreateIndex
CREATE INDEX "invites_group_id_expires_at_idx" ON "invites"("group_id", "expires_at");

-- CreateIndex
CREATE INDEX "invites_activity_id_expires_at_idx" ON "invites"("activity_id", "expires_at");

-- CreateIndex
CREATE INDEX "invite_claims_user_id_created_at_idx" ON "invite_claims"("user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "invite_claims_invite_id_user_id_key" ON "invite_claims"("invite_id", "user_id");

-- AddForeignKey
ALTER TABLE "invites" ADD CONSTRAINT "invites_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invites" ADD CONSTRAINT "invites_activity_id_fkey" FOREIGN KEY ("activity_id") REFERENCES "activities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invites" ADD CONSTRAINT "invites_inviter_id_fkey" FOREIGN KEY ("inviter_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invites" ADD CONSTRAINT "invites_target_user_id_fkey" FOREIGN KEY ("target_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invite_claims" ADD CONSTRAINT "invite_claims_invite_id_fkey" FOREIGN KEY ("invite_id") REFERENCES "invites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invite_claims" ADD CONSTRAINT "invite_claims_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "invites" ADD CONSTRAINT "invites_exactly_one_target_check" CHECK (
  (target_type = 'GROUP' AND group_id IS NOT NULL AND activity_id IS NULL)
  OR (target_type = 'ACTIVITY' AND activity_id IS NOT NULL AND group_id IS NULL)
);
ALTER TABLE "invites" ADD CONSTRAINT "invites_usage_check" CHECK (
  used_count >= 0 AND (max_uses IS NULL OR (max_uses > 0 AND used_count <= max_uses))
);
