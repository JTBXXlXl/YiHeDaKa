-- CreateEnum
CREATE TYPE "ActivityType" AS ENUM ('CHECKIN', 'SIGNIN');

-- CreateEnum
CREATE TYPE "ActivityStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ENDED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "ActivityVisibility" AS ENUM ('PRIVATE', 'DISCOVERABLE');

-- CreateEnum
CREATE TYPE "ActivityJoinPolicy" AS ENUM ('DIRECT', 'APPROVAL');

-- CreateEnum
CREATE TYPE "ActivityFrequencyType" AS ENUM ('DAILY', 'WEEKLY', 'CUSTOM');

-- CreateEnum
CREATE TYPE "ActivityMemberRole" AS ENUM ('OWNER', 'PARTICIPANT');

-- CreateEnum
CREATE TYPE "ActivityMemberStatus" AS ENUM ('ACTIVE', 'PENDING', 'LEFT', 'REMOVED');

-- CreateTable
CREATE TABLE "activities" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "group_id" UUID,
    "creation_key" VARCHAR(80),
    "creation_hash" CHAR(64),
    "type" "ActivityType" NOT NULL,
    "title" VARCHAR(100) NOT NULL,
    "description" VARCHAR(2000),
    "timezone" VARCHAR(64) NOT NULL DEFAULT 'Asia/Shanghai',
    "start_at" TIMESTAMPTZ(3) NOT NULL,
    "end_at" TIMESTAMPTZ(3),
    "join_policy" "ActivityJoinPolicy" NOT NULL DEFAULT 'APPROVAL',
    "visibility" "ActivityVisibility" NOT NULL DEFAULT 'PRIVATE',
    "status" "ActivityStatus" NOT NULL DEFAULT 'DRAFT',
    "published_at" TIMESTAMPTZ(3),
    "ended_at" TIMESTAMPTZ(3),
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "activities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "activity_rules" (
    "id" UUID NOT NULL,
    "activity_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "frequency_type" "ActivityFrequencyType" NOT NULL,
    "weekdays" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "custom_dates" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "daily_start_time" CHAR(5),
    "daily_end_time" CHAR(5),
    "daily_submission_limit" SMALLINT NOT NULL DEFAULT 1,
    "content_rule" JSONB NOT NULL,
    "allow_view_others" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "activity_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "activity_members" (
    "id" UUID NOT NULL,
    "activity_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "ActivityMemberRole" NOT NULL DEFAULT 'PARTICIPANT',
    "status" "ActivityMemberStatus" NOT NULL DEFAULT 'ACTIVE',
    "joined_at" TIMESTAMPTZ(3),
    "left_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "activity_members_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "activities_group_id_status_created_at_idx" ON "activities"("group_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "activities_owner_id_status_created_at_idx" ON "activities"("owner_id", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "activities_owner_id_creation_key_key" ON "activities"("owner_id", "creation_key");

-- CreateIndex
CREATE UNIQUE INDEX "activity_rules_activity_id_key" ON "activity_rules"("activity_id");

-- CreateIndex
CREATE INDEX "activity_members_user_id_status_created_at_idx" ON "activity_members"("user_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "activity_members_activity_id_status_joined_at_idx" ON "activity_members"("activity_id", "status", "joined_at");

-- CreateIndex
CREATE UNIQUE INDEX "activity_members_activity_id_user_id_key" ON "activity_members"("activity_id", "user_id");

CREATE UNIQUE INDEX "activity_members_one_active_owner" ON "activity_members"("activity_id") WHERE "role" = 'OWNER' AND "status" = 'ACTIVE';
ALTER TABLE "activities" ADD CONSTRAINT "activities_title_nonblank" CHECK (char_length(btrim("title")) BETWEEN 2 AND 100);
ALTER TABLE "activities" ADD CONSTRAINT "activities_time_order" CHECK ("end_at" IS NULL OR "end_at" > "start_at");
ALTER TABLE "activity_rules" ADD CONSTRAINT "activity_rules_limit_range" CHECK ("daily_submission_limit" BETWEEN 1 AND 10);
ALTER TABLE "activity_rules" ADD CONSTRAINT "activity_rules_version_positive" CHECK ("version" > 0);
ALTER TABLE "activity_rules" ADD CONSTRAINT "activity_rules_content_object" CHECK (jsonb_typeof("content_rule") = 'object');
ALTER TABLE "activity_rules" ADD CONSTRAINT "activity_rules_frequency_shape" CHECK (
  ("frequency_type" = 'DAILY' AND cardinality("weekdays") = 0 AND cardinality("custom_dates") = 0) OR
  ("frequency_type" = 'WEEKLY' AND cardinality("weekdays") > 0 AND cardinality("custom_dates") = 0) OR
  ("frequency_type" = 'CUSTOM' AND cardinality("weekdays") = 0 AND cardinality("custom_dates") > 0)
);
ALTER TABLE "activity_rules" ADD CONSTRAINT "activity_rules_daily_window" CHECK (
  ("daily_start_time" IS NULL AND "daily_end_time" IS NULL) OR
  ("daily_start_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "daily_end_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "daily_end_time" > "daily_start_time")
);

-- AddForeignKey
ALTER TABLE "activities" ADD CONSTRAINT "activities_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activities" ADD CONSTRAINT "activities_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activity_rules" ADD CONSTRAINT "activity_rules_activity_id_fkey" FOREIGN KEY ("activity_id") REFERENCES "activities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activity_members" ADD CONSTRAINT "activity_members_activity_id_fkey" FOREIGN KEY ("activity_id") REFERENCES "activities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activity_members" ADD CONSTRAINT "activity_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
