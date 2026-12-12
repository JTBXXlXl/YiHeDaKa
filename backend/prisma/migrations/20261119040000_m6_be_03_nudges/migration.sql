CREATE TABLE nudge_batches (
  id uuid PRIMARY KEY,
  actor_id uuid NOT NULL REFERENCES users(id),
  activity_id uuid NOT NULL REFERENCES activities(id),
  business_date date NOT NULL,
  request_key varchar(80) NOT NULL,
  request_hash char(64) NOT NULL,
  mode varchar(16) NOT NULL,
  status varchar(16) NOT NULL DEFAULT 'PROCESSING',
  requested_count integer NOT NULL DEFAULT 0,
  eligible_count integer NOT NULL DEFAULT 0,
  sent_count integer NOT NULL DEFAULT 0,
  failed_count integer NOT NULL DEFAULT 0,
  skipped_count integer NOT NULL DEFAULT 0,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  completed_at timestamptz(3),
  UNIQUE(actor_id,request_key),
  CONSTRAINT nudge_batch_mode_check CHECK (mode IN ('SINGLE','INCOMPLETE'))
);
CREATE INDEX nudge_batches_activity_idx ON nudge_batches(activity_id,created_at DESC);
CREATE TABLE nudge_deliveries (
  id uuid PRIMARY KEY,
  batch_id uuid NOT NULL REFERENCES nudge_batches(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES users(id),
  activity_id uuid NOT NULL REFERENCES activities(id),
  recipient_id uuid NOT NULL REFERENCES users(id),
  business_date date NOT NULL,
  template_id varchar(100) NOT NULL,
  status varchar(16) NOT NULL,
  reason varchar(64),
  sent_at timestamptz(3),
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  UNIQUE(batch_id,recipient_id),
  CONSTRAINT nudge_delivery_status_check CHECK (status IN ('RESERVED','SENT','FAILED','SKIPPED','UNKNOWN'))
);
CREATE INDEX nudge_deliveries_limit_idx ON nudge_deliveries(actor_id,activity_id,recipient_id,business_date,status,sent_at DESC);
