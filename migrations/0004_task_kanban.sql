-- Additive migration: add status and priority to tasks for Kanban Board
ALTER TABLE tasks ADD COLUMN status TEXT NOT NULL DEFAULT 'To Do'
  CHECK (status IN ('To Do', 'In Progress', 'Done'));

ALTER TABLE tasks ADD COLUMN priority TEXT NOT NULL DEFAULT 'Medium'
  CHECK (priority IN ('Low', 'Medium', 'High'));

UPDATE tasks SET status = 'Done' WHERE completed = 1;

CREATE INDEX IF NOT EXISTS idx_tasks_user_status
ON tasks(user_id, status);
