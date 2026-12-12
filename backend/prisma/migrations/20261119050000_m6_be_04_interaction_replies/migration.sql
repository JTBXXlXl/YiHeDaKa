ALTER TABLE activities ADD COLUMN interaction_enabled boolean NOT NULL DEFAULT true;
ALTER TABLE checkin_comments ADD COLUMN parent_id uuid NULL;
ALTER TABLE checkin_comments ADD COLUMN root_id uuid NULL;
ALTER TABLE checkin_comments ADD CONSTRAINT checkin_comments_parent_fk FOREIGN KEY (parent_id) REFERENCES checkin_comments(id) ON DELETE RESTRICT;
ALTER TABLE checkin_comments ADD CONSTRAINT checkin_comments_root_fk FOREIGN KEY (root_id) REFERENCES checkin_comments(id) ON DELETE RESTRICT;
CREATE INDEX checkin_comments_root_idx ON checkin_comments(root_id,deleted_at,created_at);
