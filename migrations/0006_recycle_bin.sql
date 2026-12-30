-- Additive migration: soft deletion (deleted_at) for Recycle Bin & Restore
ALTER TABLE notes ADD COLUMN deleted_at TEXT;
ALTER TABLE projects ADD COLUMN deleted_at TEXT;
ALTER TABLE tasks ADD COLUMN deleted_at TEXT;
ALTER TABLE areas ADD COLUMN deleted_at TEXT;
ALTER TABLE resources ADD COLUMN deleted_at TEXT;

CREATE INDEX IF NOT EXISTS idx_notes_user_deleted_at ON notes(user_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_projects_user_deleted_at ON projects(user_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_tasks_user_deleted_at ON tasks(user_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_areas_user_deleted_at ON areas(user_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_resources_user_deleted_at ON resources(user_id, deleted_at);
