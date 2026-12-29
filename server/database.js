
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const MIGRATIONS_DIR = path.join(__dirname, "..", "migrations");

const MIGRATIONS = [
  "0001_initial_schema.sql",
  "0002_authentication.sql",
];

const REQUIRED_TABLES = [
  "projects",
  "tasks",
  "notes",
  "areas",
  "resources",
  "user_settings",
  "qassist_conversations",
  "qassist_messages",
  "workspace_meta",
];

function tableExists(db, tableName) {
  return Boolean(
    db.prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?"
    ).get(tableName)
  );
}


function recordMigration(db, migrationName) {
  db.prepare(`
    INSERT OR IGNORE INTO schema_migrations (name)
    VALUES (?)
  `).run(migrationName);
}

function runMigration(db, migrationName) {
  const migrationPath = path.join(MIGRATIONS_DIR, migrationName);

  if (!fs.existsSync(migrationPath)) {
    throw new Error(`Migration file not found: ${migrationName}`);
  }

  const migration = fs.readFileSync(migrationPath, "utf8");

  db.exec("BEGIN IMMEDIATE");

  try {
    db.exec(migration);
    recordMigration(db, migrationName);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function initializeMigrationTracker(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (
        strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      )
    );
  `);
}

function initializeInitialMigration(db) {
  const hasProjects = tableExists(db, "projects");

  if (!hasProjects) {
    const migrationCount = db.prepare(
      "SELECT COUNT(*) AS total FROM schema_migrations"
    ).get().total;

    if (migrationCount > 0) {
      throw new Error(
        "Migration history exists, but the initial schema is missing."
      );
    }

    runMigration(db, MIGRATIONS[0]);
    return;
  }

  const missingTables = REQUIRED_TABLES.filter(
    (table) => !tableExists(db, table)
  );

  if (missingTables.length > 0) {
    throw new Error(
      `Existing database schema is incomplete. Missing tables: ${missingTables.join(", ")}`
    );
  }

  recordMigration(db, MIGRATIONS[0]);
}

function applyPendingMigrations(db) {
  for (const migrationName of MIGRATIONS.slice(1)) {
    const alreadyApplied = db.prepare(`
      SELECT 1
      FROM schema_migrations
      WHERE name = ?
    `).get(migrationName);

    if (alreadyApplied) {
      continue;
    }

    runMigration(db, migrationName);
  }
}

function createDatabase(databasePath) {
  const resolvedPath =
    databasePath ||
    path.join(__dirname, "data", "researchflow.sqlite");

  if (resolvedPath !== ":memory:") {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }

  const db = new DatabaseSync(resolvedPath);

  try {
    db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA journal_mode = WAL;
    `);

    initializeMigrationTracker(db);
    initializeInitialMigration(db);
    applyPendingMigrations(db);

    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

module.exports = {
  createDatabase,
};
