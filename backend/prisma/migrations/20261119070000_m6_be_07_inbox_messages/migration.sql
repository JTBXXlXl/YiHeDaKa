CREATE TABLE inbox_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  kind varchar(32) NOT NULL CHECK (kind IN ('COMMENT','REPLY','REVIEW','LIKE_SUMMARY','REPORT_RESULT')),
  dedupe_key varchar(160) NOT NULL UNIQUE,
  actor_id uuid REFERENCES users(id) ON DELETE RESTRICT,
  submission_id uuid REFERENCES checkin_submissions(id) ON DELETE RESTRICT,
  target_id uuid,
  bucket_date date,
  item_count integer NOT NULL DEFAULT 1 CHECK (item_count >= 0),
  read_at timestamptz(3),
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now()
);
CREATE INDEX inbox_messages_user_created_idx ON inbox_messages(user_id,created_at DESC);
