
-- ResearchFlow: Authentication and multi-user database preparation
-- Existing workspace records remain unassigned (user_id = NULL)
-- until the protected one-time ownership claim is completed.

-- 1. User accounts
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (email = lower(trim(email))),
  CHECK (length(trim(display_name)) > 0)
);

-- 2. Login sessions
-- Only a hash of the session token will be stored here.
CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id
ON sessions(user_id);

CREATE INDEX IF NOT EXISTS idx_sessions_expires_at
ON sessions(expires_at);

-- 3. Add account ownership to existing workspace tables.
-- Existing rows intentionally remain NULL until ownership is claimed.

ALTER TABLE projects
ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE tasks
ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE notes
ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE areas
ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE resources
ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE qassist_conversations
ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;

-- 4. Ownership indexes
CREATE INDEX IF NOT EXISTS idx_projects_user_id
ON projects(user_id);

CREATE INDEX IF NOT EXISTS idx_tasks_user_id
ON tasks(user_id);

CREATE INDEX IF NOT EXISTS idx_notes_user_id
ON notes(user_id);

CREATE INDEX IF NOT EXISTS idx_areas_user_id
ON areas(user_id);

CREATE INDEX IF NOT EXISTS idx_resources_user_id
ON resources(user_id);

CREATE INDEX IF NOT EXISTS idx_qassist_conversations_user_id
ON qassist_conversations(user_id);

-- 5. Replace singleton settings with user-specific settings.
-- Preserve the existing profile and theme as an unassigned legacy row.

ALTER TABLE user_settings
RENAME TO legacy_user_settings;

CREATE TABLE user_settings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  profile TEXT NOT NULL DEFAULT '',
  theme TEXT NOT NULL DEFAULT 'dark'
    CHECK (theme IN ('dark', 'light')),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO user_settings (id, user_id, profile, theme, updated_at)
SELECT id, NULL, profile, theme, updated_at
FROM legacy_user_settings;

DROP TABLE legacy_user_settings;

-- 6. User-specific workspace metadata
CREATE TABLE IF NOT EXISTS user_workspace_meta (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT,
  PRIMARY KEY (user_id, key)
);

-- 7. Protect the one-time legacy workspace ownership claim.
-- A single row can exist in this table.
-- The application must insert it transactionally during the claim.

CREATE TABLE IF NOT EXISTS legacy_workspace_claim (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  claimed_by_user_id INTEGER NOT NULL UNIQUE
  REFERENCES users(id) ON DELETE RESTRICT,
  claimed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
