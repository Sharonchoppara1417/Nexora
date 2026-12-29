
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { DatabaseSync } = require("node:sqlite");

const { createDatabase } = require("./database");
const { createApp } = require("./server");

async function main() {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "researchflow-ownership-")
  );

  const databasePath = path.join(directory, "legacy.sqlite");

  let db;
  let server;

  try {
    console.log("Step 1: Creating an old-style database...");

    const initialSchema = fs.readFileSync(
      path.join(__dirname, "..", "migrations", "0001_initial_schema.sql"),
      "utf8"
    );

    const legacyDb = new DatabaseSync(databasePath);
    legacyDb.exec("PRAGMA foreign_keys = ON;");
    legacyDb.exec(initialSchema);

    console.log("Step 2: Adding sample legacy workspace data...");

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

    legacyDb.close();

    console.log("Step 3: Applying authentication migration...");

    db = createDatabase(databasePath);

    console.log("Step 4: Starting the API...");

    const app = createApp({
      db,
      generateAIResponse: async () => "Test response",
    });

    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");

    const baseUrl = `http://127.0.0.1:${server.address().port}/api`;

    async function register(email, displayName) {
      const response = await fetch(`${baseUrl}/auth/register`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email,
          displayName,
          password: "TestPassword123!",
        }),
      });

      const data = await response.json();

      assert.equal(
        response.status,
        201,
        `Registration failed: ${JSON.stringify(data)}`
      );

      return data.user;
    }

    console.log("Step 5: Registering the first account...");

    const firstUser = await register(
      "first@example.com",
      "First User"
    );

    console.log("SUCCESS: First account registered.");

    console.log("Step 6: Checking legacy data ownership...");

    for (const table of [
      "projects",
      "tasks",
      "notes",
      "areas",
      "resources",
      "qassist_conversations",
    ]) {
      const row = db.prepare(`
        SELECT user_id
        FROM ${table}
        WHERE id = 1
      `).get();

      assert.equal(
        row.user_id,
        firstUser.id,
        `${table} was not assigned to the first user`
      );
    }

    const settings = db.prepare(`
      SELECT user_id, profile, theme
      FROM user_settings
    `).get();

    assert.equal(settings.user_id, firstUser.id);
    assert.equal(settings.profile, "Legacy Profile");
    assert.equal(settings.theme, "light");

    const claim = db.prepare(`
      SELECT claimed_by_user_id
      FROM legacy_workspace_claim
      WHERE id = 1
    `).get();

    assert.equal(claim.claimed_by_user_id, firstUser.id);

    console.log("SUCCESS: First user owns all legacy workspace records.");
    console.log("SUCCESS: Legacy settings were preserved.");

    console.log("Step 7: Registering the second account...");

    const secondUser = await register(
      "second@example.com",
      "Second User"
    );

    console.log("SUCCESS: Second account registered.");

    console.log("Step 8: Checking second-user isolation...");

    for (const table of [
      "projects",
      "tasks",
      "notes",
      "areas",
      "resources",
      "qassist_conversations",
    ]) {
      const count = db.prepare(`
        SELECT COUNT(*) AS total
        FROM ${table}
        WHERE user_id = ?
      `).get(secondUser.id).total;

      assert.equal(
        count,
        0,
        `Second user unexpectedly received records from ${table}`
      );
    }

    const secondSettings = db.prepare(`
      SELECT id
      FROM user_settings
      WHERE user_id = ?
    `).get(secondUser.id);

    assert.equal(
      secondSettings,
      undefined,
      "Second user unexpectedly received the legacy settings row"
    );

    const finalClaim = db.prepare(`
      SELECT claimed_by_user_id
      FROM legacy_workspace_claim
      WHERE id = 1
    `).get();

    assert.equal(finalClaim.claimed_by_user_id, firstUser.id);

    console.log("SUCCESS: Second user received no legacy records.");
    console.log("SUCCESS: Legacy ownership was not transferred.");

    console.log("");
    console.log("ALL LEGACY OWNERSHIP TESTS PASSED.");
  } finally {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }

    if (db) {
      db.close();
    }

    fs.rmSync(directory, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error("LEGACY OWNERSHIP TEST FAILED:");
  console.error(error);
  process.exitCode = 1;
});
