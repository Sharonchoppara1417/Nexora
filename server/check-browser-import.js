
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { createDatabase } = require("./database");
const { getWorkspace, importWorkspace } = require("./server");

function createTestUser(db, email, displayName) {
  const result = db.prepare(`
    INSERT INTO users (email, display_name, password_hash)
    VALUES (?, ?, ?)
  `).run(email, displayName, "test-password-hash");

  return Number(result.lastInsertRowid);
}

function run() {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "researchflow-browser-import-")
  );

  const databasePath = path.join(directory, "workspace.sqlite");
  let db;

  try {
    console.log("Step 1: Creating temporary database...");

    db = createDatabase(databasePath);

    console.log("Step 2: Creating test accounts...");

    const importUserId = createTestUser(
      db,
      "import-test@example.com",
      "Import Test"
    );

    const existingUserId = createTestUser(
      db,
      "existing-test@example.com",
      "Existing Data Test"
    );

    console.log("Step 3: Checking empty workspace...");

    let workspace = getWorkspace(db, importUserId);

    assert.equal(workspace.needsImport, true);

    console.log("SUCCESS: Empty workspace allows browser import.");

    console.log("Step 4: Importing sample browser data...");

    const legacyData = {
      projects: [
        {
          id: "old-project-1",
          name: "Browser Import Test",
          category: "Learning",
          priority: "High",
          status: "In Progress",
        },
      ],
      tasks: [],
      notes: [],
      areas: [],
      resources: [],
      messages: [],
      settings: {
        profile: "Import Test",
        theme: "light",
      },
    };

    const result = importWorkspace(
      db,
      legacyData,
      importUserId
    );

    assert.equal(result.imported, true);

    console.log("SUCCESS: Browser data imported.");

    console.log("Step 5: Verifying imported data...");

    workspace = getWorkspace(db, importUserId);

    assert.equal(workspace.needsImport, false);
    assert.equal(workspace.projects.length, 1);
    assert.equal(
      workspace.projects[0].name,
      "Browser Import Test"
    );

    console.log("SUCCESS: Imported project is available.");

    console.log("Step 6: Checking duplicate import protection...");

    const secondResult = importWorkspace(
      db,
      legacyData,
      importUserId
    );

    assert.equal(secondResult.imported, false);

    console.log("SUCCESS: Duplicate import was prevented.");

    console.log("Step 7: Checking existing database data protection...");

    db.prepare(`
      INSERT INTO projects
        (name, category, priority, status, user_id)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      "Existing Database Project",
      "Work",
      "Medium",
      "In Progress",
      existingUserId
    );

    workspace = getWorkspace(db, existingUserId);

    assert.equal(workspace.needsImport, false);

    const protectedResult = importWorkspace(
      db,
      legacyData,
      existingUserId
    );

    assert.equal(protectedResult.imported, false);

    workspace = getWorkspace(db, existingUserId);

    assert.equal(workspace.projects.length, 1);
    assert.equal(
      workspace.projects[0].name,
      "Existing Database Project"
    );

    console.log("SUCCESS: Existing database data was protected.");

    console.log("Step 8: Reopening temporary database...");

    db.close();
    db = createDatabase(databasePath);

    workspace = getWorkspace(db, importUserId);

    assert.equal(workspace.projects.length, 1);
    assert.equal(
      workspace.projects[0].name,
      "Browser Import Test"
    );

    console.log("SUCCESS: Imported data survived database reopening.");

    workspace = getWorkspace(db, existingUserId);

    assert.equal(workspace.projects.length, 1);
    assert.equal(
      workspace.projects[0].name,
      "Existing Database Project"
    );

    console.log("SUCCESS: Existing data survived database reopening.");

    console.log("\nALL BROWSER IMPORT TESTS PASSED.");
  } finally {
    if (db) {
      db.close();
    }

    fs.rmSync(directory, {
      recursive: true,
      force: true,
    });
  }
}

run();
