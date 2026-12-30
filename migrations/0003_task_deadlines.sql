-- Additive migration: add optional due_date (YYYY-MM-DD) to tasks for Calendar & Deadline Management
ALTER TABLE tasks ADD COLUMN due_date TEXT;

CREATE INDEX IF NOT EXISTS idx_tasks_user_due_date
ON tasks(user_id, due_date);
