
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

const { createDatabase } = require("./database");

const directory = fs.mkdtempSync(
  path.join(os.tmpdir(), "researchflow-legacy-check-")
);

const databasePath = path.join(directory, "legacy.sqlite");

function tableExists(db, tableName) {
  return Boolean(
    db.prepare(`
      SELECT 1 FROM sqlite_master
      WHERE type = 'table' AND name = ?
    `).get(tableName)
  );
}

try {
  console.log("Step 1: Creating an old-style database...");

  const db = createDatabase(":memory:");

  const initialSchema = fs.readFileSync(
    path.join(__dirname, "..", "migrations", "0001_initial_schema.sql"),
    "utf8"
  );

  db.exec(initialSchema);

  console.log("Step 2: Adding sample legacy workspace data...");

  db.prepare(`
    INSERT INTO projects (id, name, category, priority, status)
    VALUES (1, 'Legacy Project', 'Portfolio', 'High', 'In Progress')
  `).run();

  db.prepare(`
    INSERT INTO tasks (id, title, project_id, completed)
    VALUES (1, 'Legacy Task', 1, 0)
  `).run();

  db.prepare(`
    INSERT INTO notes (id, title, content)
    VALUES (1, 'Legacy Note', 'Preserve this note')
  `).run();

  db.prepare(`
    INSERT INTO areas (id, name, description)
    VALUES (1, 'Legacy Area', 'Preserve this area')
  `).run();

  db.prepare(`
    INSERT INTO resources (id, title, url)
    VALUES (1, 'Legacy Resource', 'https://example.com')
  `).run();

  db.prepare(`
    INSERT INTO user_settings (id, profile, theme)
    VALUES (1, 'Legacy Profile', 'light')
  `).run();

  db.prepare(`
    INSERT INTO qassist_conversations (id, title)
    VALUES (1, 'Legacy Conversation')
  `).run();

  db.prepare(`
    INSERT INTO qassist_messages
      (id, conversation_id, role, text)
    VALUES (1, 1, 'user', 'Legacy QAssist message')
  `).run();

  db.prepare(`
    INSERT INTO workspace_meta (key, value)
    VALUES ('legacy_test', 'preserved')
  `).run();

  db.close();

  console.log("Step 3: Applying authentication migration...");

  // Create a real temporary SQLite file containing the old schema.
  const legacyDb = new (require("node:sqlite").DatabaseSync)(databasePath);

  legacyDb.exec("PRAGMA foreign_keys = ON;");
  legacyDb.exec(initialSchema);

  legacyDb.prepare(`
    INSERT INTO projects (id, name, category, priority, status)
    VALUES (1, 'Legacy Project', 'Portfolio', 'High', 'In Progress')
  `).run();

  legacyDb.prepare(`
    INSERT INTO tasks (id, title, project_id, completed)
    VALUES (1, 'Legacy Task', 1, 0)
  `).run();

  legacyDb.prepare(`
    INSERT INTO notes (id, title, content)
    VALUES (1, 'Legacy Note', 'Preserve this note')
  `).run();

  legacyDb.prepare(`
    INSERT INTO areas (id, name, description)
    VALUES (1, 'Legacy Area', 'Preserve this area')
  `).run();

  legacyDb.prepare(`
    INSERT INTO resources (id, title, url)
    VALUES (1, 'Legacy Resource', 'https://example.com')
  `).run();

  legacyDb.prepare(`
    INSERT INTO user_settings (id, profile, theme)
    VALUES (1, 'Legacy Profile', 'light')
  `).run();

  legacyDb.prepare(`
    INSERT INTO qassist_conversations (id, title)
    VALUES (1, 'Legacy Conversation')
  `).run();

  legacyDb.prepare(`
    INSERT INTO qassist_messages
      (id, conversation_id, role, text)
    VALUES (1, 1, 'user', 'Legacy QAssist message')
  `).run();

  legacyDb.prepare(`
    INSERT INTO workspace_meta (key, value)
    VALUES ('legacy_test', 'preserved')
  `).run();

  legacyDb.close();

  const migratedDb = createDatabase(databasePath);

  console.log("Step 4: Verifying preserved workspace records...");

  assert.equal(
    migratedDb.prepare("SELECT name FROM projects WHERE id = 1").get().name,
    "Legacy Project"
  );

  assert.equal(
    migratedDb.prepare("SELECT title FROM tasks WHERE id = 1").get().title,
    "Legacy Task"
  );

  assert.equal(
    migratedDb.prepare("SELECT title FROM notes WHERE id = 1").get().title,
    "Legacy Note"
  );

  assert.equal(
    migratedDb.prepare("SELECT name FROM areas WHERE id = 1").get().name,
    "Legacy Area"
  );

  assert.equal(
    migratedDb.prepare("SELECT title FROM resources WHERE id = 1").get().title,
    "Legacy Resource"
  );

  assert.equal(
    migratedDb.prepare("SELECT text FROM qassist_messages WHERE id = 1").get().text,
    "Legacy QAssist message"
  );

  console.log("Step 5: Verifying ownership and settings...");

  for (const table of [
    "projects",
    "tasks",
    "notes",
    "areas",
    "resources",
    "qassist_conversations",
  ]) {
    const row = migratedDb.prepare(
      `SELECT user_id FROM ${table} WHERE id = 1`
    ).get();

    assert.equal(row.user_id, null, `${table} should remain unassigned`);
  }

  const settings = migratedDb.prepare(`
    SELECT profile, theme FROM user_settings
  `).get();

  assert.equal(settings.profile, "Legacy Profile");
  assert.equal(settings.theme, "light");

  assert.equal(
    migratedDb.prepare(
      "SELECT value FROM workspace_meta WHERE key = 'legacy_test'"
    ).get().value,
    "preserved"
  );

  assert.equal(tableExists(migratedDb, "legacy_user_settings"), false);
  assert.equal(tableExists(migratedDb, "user_workspace_meta"), true);
  assert.equal(tableExists(migratedDb, "legacy_workspace_claim"), true);

  migratedDb.close();

  console.log("Step 6: Reopening the migrated database...");

  const reopenedDb = createDatabase(databasePath);

  const migrationCount = reopenedDb.prepare(`
    SELECT COUNT(*) AS total FROM schema_migrations
  `).get().total;

  assert.equal(migrationCount, 2);

  assert.equal(
    reopenedDb.prepare("SELECT COUNT(*) AS total FROM projects").get().total,
    1
  );

  assert.equal(
    reopenedDb.prepare("SELECT COUNT(*) AS total FROM qassist_messages").get().total,
    1
  );

  reopenedDb.close();

  console.log("SUCCESS: Existing workspace data was preserved.");
  console.log("SUCCESS: Legacy ownership remains unassigned.");
  console.log("SUCCESS: Profile and theme were preserved.");
  console.log("SUCCESS: QAssist messages and conversations were preserved.");
  console.log("SUCCESS: Migration history contains exactly two migrations.");
} catch (error) {
  console.error("LEGACY MIGRATION CHECK FAILED:");
  console.error(error);
  process.exitCode = 1;
} finally {
  fs.rmSync(directory, { recursive: true, force: true });
}

