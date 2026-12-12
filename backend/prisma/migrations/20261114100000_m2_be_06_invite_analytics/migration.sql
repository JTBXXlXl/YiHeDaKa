CREATE TABLE "invite_channels" (
  "id" UUID NOT NULL,
  "invite_id" UUID NOT NULL,
  "channel_code" VARCHAR(32) NOT NULL,
  "carrier_type" VARCHAR(16) NOT NULL,
  "scene_hash" CHAR(64),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "invite_channels_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "invite_channels_invite_id_fkey" FOREIGN KEY ("invite_id") REFERENCES "invites"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "invite_channels_carrier_type_check" CHECK ("carrier_type" IN ('CARD','URL_LINK','MINI_CODE','POSTER')),
  CONSTRAINT "invite_channels_code_check" CHECK ("channel_code" ~ '^[A-Za-z0-9_-]{1,32}$')
);
CREATE UNIQUE INDEX "invite_channels_invite_id_channel_code_carrier_type_key" ON "invite_channels"("invite_id", "channel_code", "carrier_type");
CREATE UNIQUE INDEX "invite_channels_scene_hash_key" ON "invite_channels"("scene_hash");
CREATE INDEX "invite_channels_invite_id_created_at_idx" ON "invite_channels"("invite_id", "created_at");
ALTER TABLE "invite_claims" ADD COLUMN "channel_id" UUID;
ALTER TABLE "invite_claims" ADD COLUMN "group_application_id" UUID;
ALTER TABLE "invite_claims" ADD CONSTRAINT "invite_claims_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "invite_channels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "invite_claims_channel_id_created_at_idx" ON "invite_claims"("channel_id", "created_at");
CREATE INDEX "invite_claims_group_application_id_idx" ON "invite_claims"("group_application_id");
CREATE TABLE "invite_events" (
  "id" UUID NOT NULL,
  "invite_id" UUID NOT NULL,
  "channel_id" UUID,
  "event_type" VARCHAR(20) NOT NULL,
  "visitor_user_id" UUID,
  "dedupe_hash" CHAR(64) NOT NULL,
  "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "invite_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "invite_events_invite_id_fkey" FOREIGN KEY ("invite_id") REFERENCES "invites"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "invite_events_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "invite_channels"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "invite_events_type_check" CHECK ("event_type" IN ('OPEN','LOGIN','JOIN_REQUEST','JOIN_SUCCESS','REJECTED')),
  CONSTRAINT "invite_events_open_anonymous_check" CHECK ("event_type" <> 'OPEN' OR "visitor_user_id" IS NULL)
);
CREATE UNIQUE INDEX "invite_events_dedupe_hash_key" ON "invite_events"("dedupe_hash");
CREATE INDEX "invite_events_invite_id_event_type_occurred_at_idx" ON "invite_events"("invite_id", "event_type", "occurred_at");
CREATE INDEX "invite_events_channel_id_event_type_occurred_at_idx" ON "invite_events"("channel_id", "event_type", "occurred_at");
