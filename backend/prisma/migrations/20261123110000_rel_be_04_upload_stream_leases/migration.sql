CREATE TABLE upload_stream_leases (
    id uuid PRIMARY KEY,
    session_id uuid NOT NULL REFERENCES upload_sessions(id) ON DELETE CASCADE,
    owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    temp_object_key varchar(255) NOT NULL UNIQUE,
    status varchar(16) NOT NULL CHECK (status IN ('ACTIVE', 'RELEASED', 'EXPIRED')),
    expires_at timestamptz(3) NOT NULL,
    created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX upload_stream_leases_one_active_session ON upload_stream_leases(session_id) WHERE status = 'ACTIVE';
CREATE INDEX upload_stream_leases_status_expires_at_idx ON upload_stream_leases(status, expires_at);
CREATE INDEX upload_stream_leases_owner_id_status_expires_at_idx ON upload_stream_leases(owner_id, status, expires_at);
