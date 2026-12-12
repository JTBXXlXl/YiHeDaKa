CREATE TABLE feedback_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  request_key varchar(80) NOT NULL,
  request_hash char(64) NOT NULL,
  category varchar(32) NOT NULL CHECK (category IN (
    'BUG','ACCOUNT','CHECKIN_UPLOAD','REMINDER_NOTIFY','PRIVACY_SAFETY','OTHER'
  )),
  status varchar(16) NOT NULL CHECK (status IN (
    'OPEN','IN_PROGRESS','WAITING_USER','RESOLVED','CLOSED'
  )),
  priority varchar(8) NOT NULL CHECK (priority IN ('P0','P1','P2','P3')),
  subject varchar(40) NOT NULL,
  description text NOT NULL,
  contact_phone_ciphertext text,
  contact_phone_masked varchar(40),
  client_context jsonb,
  assignee_id uuid REFERENCES users(id) ON DELETE RESTRICT,
  resolution varchar(40),
  reopen_reason varchar(200),
  first_resolved_at timestamptz(3),
  resolved_at timestamptz(3),
  closed_at timestamptz(3),
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT feedback_tickets_subject_not_blank CHECK (char_length(btrim(subject)) BETWEEN 1 AND 40),
  CONSTRAINT feedback_tickets_description_not_blank CHECK (char_length(btrim(description)) BETWEEN 1 AND 2000),
  CONSTRAINT feedback_tickets_user_request_key_unique UNIQUE (user_id, request_key)
);
CREATE INDEX feedback_tickets_user_created_idx ON feedback_tickets(user_id, created_at DESC);
CREATE INDEX feedback_tickets_status_priority_created_idx ON feedback_tickets(status, priority, created_at DESC);
CREATE INDEX feedback_tickets_assignee_status_created_idx ON feedback_tickets(assignee_id, status, created_at DESC);

CREATE TABLE feedback_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES feedback_tickets(id) ON DELETE RESTRICT,
  sender_type varchar(16) NOT NULL CHECK (sender_type IN ('USER','STAFF','STAFF_INTERNAL','SYSTEM')),
  sender_id uuid REFERENCES users(id) ON DELETE RESTRICT,
  body text NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT feedback_messages_body_not_blank CHECK (char_length(btrim(body)) BETWEEN 1 AND 2000),
  CONSTRAINT feedback_messages_sender_consistency CHECK (
    (sender_type = 'SYSTEM' AND sender_id IS NULL) OR
    (sender_type IN ('USER','STAFF','STAFF_INTERNAL') AND sender_id IS NOT NULL)
  )
);
CREATE INDEX feedback_messages_ticket_created_idx ON feedback_messages(ticket_id, created_at);

CREATE TABLE feedback_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES feedback_tickets(id) ON DELETE RESTRICT,
  message_id uuid REFERENCES feedback_messages(id) ON DELETE RESTRICT,
  file_id uuid NOT NULL UNIQUE REFERENCES files(id) ON DELETE RESTRICT,
  purpose varchar(32) NOT NULL DEFAULT 'FEEDBACK_ATTACHMENT'
    CHECK (purpose = 'FEEDBACK_ATTACHMENT'),
  created_at timestamptz(3) NOT NULL DEFAULT now()
);
CREATE INDEX feedback_attachments_ticket_created_idx ON feedback_attachments(ticket_id, created_at);
