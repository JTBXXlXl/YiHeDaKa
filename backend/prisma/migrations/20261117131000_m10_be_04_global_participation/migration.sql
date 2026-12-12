CREATE TABLE global_leaderboard_participation (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  enabled_at TIMESTAMPTZ(3),
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT global_participation_enabled_at CHECK (NOT enabled OR enabled_at IS NOT NULL)
);
CREATE INDEX global_leaderboard_participation_enabled_user_id_idx ON global_leaderboard_participation(enabled, user_id);
