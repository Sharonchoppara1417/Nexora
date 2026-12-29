
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

const { createDatabase } = require("./database");

const directory = fs.mkdtempSync(
  path.join(os.tmpdir(), "researchflow-migration-check-")
);

const databasePath = path.join(directory, "test.sqlite");

try {
  console.log("Step 1: Creating temporary database...");

  let db = createDatabase(databasePath);

  const migrations = db.prepare(`
    SELECT name FROM schema_migrations ORDER BY name
  `).all();

  assert.deepEqual(
    migrations.map((row) => row.name),
    ["0001_initial_schema.sql", "0002_authentication.sql"]
  );

  console.log("Step 2: Checking authentication tables...");

  for (const table of ["users", "sessions", "legacy_workspace_claim"]) {
    const result = db.prepare(`
      SELECT name FROM sqlite_master
      WHERE type = 'table' AND name = ?
    `).get(table);

    assert.ok(result, `Missing table: ${table}`);
  }

  const projectColumns = db.prepare(
    "PRAGMA table_info(projects)"
  ).all();

  assert.ok(
    projectColumns.some((column) => column.name === "user_id"),
    "projects table is missing user_id"
  );

  db.close();

  console.log("Step 3: Reopening temporary database...");

  db = createDatabase(databasePath);

  const migrationCount = db.prepare(`
    SELECT COUNT(*) AS total FROM schema_migrations
  `).get().total;

  assert.equal(migrationCount, 2);

  db.close();

  console.log("SUCCESS: Both migrations applied exactly once.");
  console.log("SUCCESS: Authentication tables and user_id verified.");
  console.log("SUCCESS: Database reopened without duplicate migrations.");
} catch (error) {
  console.error("MIGRATION CHECK FAILED:");
  console.error(error);
  process.exitCode = 1;
} finally {
  fs.rmSync(directory, { recursive: true, force: true });
}
