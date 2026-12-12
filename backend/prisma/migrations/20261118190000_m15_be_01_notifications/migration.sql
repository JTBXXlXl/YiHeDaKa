CREATE TABLE activity_reminder_settings (
  activity_id uuid PRIMARY KEY REFERENCES activities(id) ON DELETE CASCADE,
  system_push_enabled boolean NOT NULL DEFAULT false,
  incomplete_reminder_enabled boolean NOT NULL DEFAULT false,
  updated_by uuid NOT NULL REFERENCES users(id),
  updated_at timestamptz(3) NOT NULL DEFAULT now()
);

CREATE TABLE wechat_subscription_grants (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  template_id varchar(100) NOT NULL,
  grant_status varchar(12) NOT NULL,
  available_count integer NOT NULL DEFAULT 0,
  reserved_count integer NOT NULL DEFAULT 0,
  last_authorized_at timestamptz(3) NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, template_id),
  CONSTRAINT grants_status_check CHECK (grant_status IN ('ACCEPT','REJECT','BAN')),
  CONSTRAINT grants_counts_check CHECK (available_count >= 0 AND reserved_count >= 0 AND reserved_count <= available_count)
);

CREATE TABLE wechat_subscription_receipts (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  template_id varchar(100) NOT NULL,
  request_key varchar(80) NOT NULL,
  grant_status varchar(12) NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  UNIQUE (user_id, request_key, template_id)
);

CREATE TABLE user_reminder_preferences (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  incomplete_opt_out boolean NOT NULL DEFAULT false,
  timezone varchar(64) NOT NULL DEFAULT 'Asia/Shanghai',
  updated_at timestamptz(3) NOT NULL DEFAULT now()
);

CREATE TABLE notification_intents (
  id uuid PRIMARY KEY,
  channel varchar(24) NOT NULL DEFAULT 'WECHAT_SUBSCRIBE',
  purpose varchar(32) NOT NULL,
  activity_id uuid NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  business_date date NOT NULL,
  template_id varchar(100) NOT NULL,
  status varchar(16) NOT NULL DEFAULT 'PENDING',
  skip_reason varchar(64),
  error_code varchar(64),
  attempts integer NOT NULL DEFAULT 0,
  trigger_at timestamptz(3) NOT NULL,
  expires_at timestamptz(3) NOT NULL,
  next_attempt_at timestamptz(3) NOT NULL DEFAULT now(),
  locked_until timestamptz(3),
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  UNIQUE (channel, purpose, activity_id, user_id, business_date),
  CONSTRAINT notification_intents_purpose_check CHECK (purpose IN ('INCOMPLETE_REMINDER','TASK_WINDOW_OPEN','PERSONAL_REMINDER')),
  CONSTRAINT notification_intents_status_check CHECK (status IN ('PENDING','SENDING','SENT','SKIPPED','FAILED','DEAD_LETTER','UNKNOWN'))
);
CREATE INDEX notification_intents_pending_idx ON notification_intents (next_attempt_at, id) WHERE status IN ('PENDING','SENDING');
CREATE INDEX notification_intents_activity_idx ON notification_intents (activity_id, business_date, status);

CREATE TABLE notification_attempts (
  id uuid PRIMARY KEY,
  intent_id uuid NOT NULL REFERENCES notification_intents(id) ON DELETE CASCADE,
  result_code varchar(64) NOT NULL,
  duration_ms integer NOT NULL DEFAULT 0,
  created_at timestamptz(3) NOT NULL DEFAULT now()
);
CREATE INDEX notification_attempts_intent_idx ON notification_attempts (intent_id, created_at DESC);
