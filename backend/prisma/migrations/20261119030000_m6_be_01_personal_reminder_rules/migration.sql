CREATE TABLE reminder_rules (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  activity_id uuid NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT true,
  remind_time time NOT NULL,
  timezone varchar(64) NOT NULL,
  weekdays smallint[] NOT NULL DEFAULT '{}',
  skip_when_completed boolean NOT NULL DEFAULT true,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  UNIQUE (user_id, activity_id),
  CONSTRAINT reminder_rules_weekdays_check CHECK (weekdays <@ ARRAY[1,2,3,4,5,6,7]::smallint[])
);
CREATE INDEX reminder_rules_enabled_idx ON reminder_rules (enabled, remind_time) WHERE enabled=true;
