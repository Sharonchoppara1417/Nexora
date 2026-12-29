import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { hashPassword, verifyPassword } from "./auth.js";
import { handleRequest } from "./index.js";
import { resolveGeminiModel } from "./qassist.js";

/*const schema = fs.readFileSync(new URL("../migrations/0001_initial_schema.sql", import.meta.url), "utf8");*/
const schema = fs.readFileSync(new URL("../migrations/0001_initial_schema.sql", import.meta.url), "utf8");
const authenticationMigration = fs.readFileSync(new URL("../migrations/0002_authentication.sql", import.meta.url), "utf8");
function createD1(databasePath = ":memory:", { applyMigrations = true } = {}) {
  const sqlite = new DatabaseSync(databasePath);
  sqlite.exec("PRAGMA foreign_keys = ON");

  if (applyMigrations) {
    // Apply the original database schema.
    sqlite.exec(schema);

    // Apply authentication and multi-user changes.
    sqlite.exec(authenticationMigration);
  }

  function prepare(sql, params = []) {
    return {
      bind(...values) {
        return prepare(sql, values);
      },
      async first() {
        return sqlite.prepare(sql).get(...params) || null;
      },
      async all() {
        return { results: sqlite.prepare(sql).all(...params) };
      },
      async run() {
        const result = sqlite.prepare(sql).run(...params);
        return {
          meta: {
            changes: Number(result.changes),
            last_row_id: Number(result.lastInsertRowid),
          },
        };
      },
    };
  }

  return {
    prepare,
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const results = [];
        for (const item of statements) results.push(await item.run());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
    close() {
      sqlite.close();
    },
  };
}







function client(db, env = {}, options = {}) {
  let cookie = "";

  return {
    async request(path, { method = "GET", body } = {}) {
      const headers = {};

      if (body !== undefined) {
        headers["Content-Type"] = "application/json";
      }

      if (cookie) {
        headers.Cookie = cookie;
      }

      const request = new Request(`https://researchflow.test/api${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });

      const response = await handleRequest(
        request,
        { DB: db, ...env },
        options
      );

      const setCookie = response.headers.get("Set-Cookie");

      if (setCookie) {
        cookie = setCookie.split(";")[0];
      }

      return {
        response,
        data: response.status === 204
          ? null
          : await response.json(),
      };
    },
  };
}
async function registerUser(api, email, displayName, password = "TestPass123!") {
  const result = await api.request("/auth/register", {
    method: "POST",
    body: {
      email,
      displayName,
      password,
    },
  });

  assert.equal(
    result.response.status,
    201,
    `Registration failed for ${email}: ${JSON.stringify(result.data)}`
  );

  assert.ok(result.data.user);
  assert.ok(result.response.headers.get("Set-Cookie"));

  return result.data.user;
}
test("Cloudflare API handles workspace CRUD and QAssist without changing the route contract", async (t) => {
  const db = createD1();
  t.after(() => db.close());
 /* const api = client(db, { generateAIResponse: async (message) => `Reply: ${message}` });*/

 const api = client(
  db,
  {},
  { generateAIResponse: async (message) => `Reply: ${message}` }
);

await registerUser(
  api,
  "workspace@test.com",
  "Workspace Tester"
);

  assert.deepEqual((await api.request("/health")).data, {
    status: "ok",
    database: "connected",
  });

  const projectResponse = await api.request("/projects", {
    method: "POST",
    body: { name: "Cloud project", category: "Testing", priority: "High" },
  });
  assert.equal(projectResponse.response.status, 201);
  const project = projectResponse.data;

  const taskResponse = await api.request("/tasks", {
    method: "POST",
    body: { title: "Linked task", projectId: project.id },
  });
  assert.equal(taskResponse.response.status, 201);
  assert.equal(taskResponse.data.project, "Cloud project");

  const renamed = await api.request(`/projects/${project.id}`, {
    method: "PUT",
    body: { name: "Renamed cloud project", category: "Testing", priority: "Medium" },
  });
  assert.equal(renamed.data.name, "Renamed cloud project");
  const updatedTask = await api.request(`/tasks/${taskResponse.data.id}`, {
    method: "PUT",
    body: { completed: true },
  });
  assert.equal(updatedTask.data.completed, true);

  const note = await api.request("/notes", {
    method: "POST",
    body: { title: "Cloud note" },
  });
  assert.equal(note.response.status, 201);
  assert.equal((await api.request(`/notes/${note.data.id}`, {
    method: "PUT",
    body: { title: "Updated note" },
  })).data.title, "Updated note");
   const deletedNote = await api.request(`/notes/${note.data.id}`, {
    method: "DELETE",
  });

  assert.equal(deletedNote.response.status, 204);

  const remainingNotes = await api.request("/notes");

  assert.equal(
    remainingNotes.data.some((item) => item.id === note.data.id),
    false
  );

  const area = await api.request("/areas", {
    method: "POST",
    body: { name: "Cloud area" },
  });
  assert.equal(area.response.status, 201);
  assert.equal((await api.request(`/areas/${area.data.id}`, { method: "DELETE" })).response.status, 204);

  const invalidResource = await api.request("/resources", {
    method: "POST",
    body: { title: "Unsafe URL", url: "javascript:alert(1)" },
  });
  assert.equal(invalidResource.response.status, 400);
  const resource = await api.request("/resources", {
    method: "POST",
    body: { title: "Documentation", url: "https://example.com" },
  });
  assert.equal(resource.response.status, 201);

  assert.deepEqual((await api.request("/settings")).data, { profile: "User", theme: "dark" });
  assert.deepEqual((await api.request("/settings", {
    method: "PUT",
    body: { profile: "Researcher", theme: "light" },
  })).data, { profile: "Researcher", theme: "light" });

  const chat = await api.request("/chat", {
    method: "POST",
    body: { message: "Explain D1" },
  });
  assert.deepEqual(chat.data, { reply: "Reply: Explain D1" });
  assert.deepEqual((await api.request("/messages")).data.map((message) => message.type), [
    "user",
    "assistant",
  ]);
  assert.equal((await api.request("/messages", { method: "DELETE" })).response.status, 204);
  assert.deepEqual((await api.request("/messages")).data, []);
});




test("QAssist calls Gemini server-side with the configured secret", async (t) => {
  const db = createD1();
  t.after(() => db.close());

  let receivedKey;

  const api = client(
    db,
    { GEMINI_API_KEY: "worker-secret" },
    {
      fetchImpl: async (url, options) => {
        assert.match(url, /generativelanguage\.googleapis\.com/);
        receivedKey = options.headers["x-goog-api-key"];

        return Response.json({
          candidates: [
            {
              content: {
                parts: [{ text: "Gemini answer" }],
              },
            },
          ],
        });
      },
    }
  );

  await registerUser(
    api,
    "gemini@test.com",
    "Gemini Tester"
  );

  const result = await api.request("/chat", {
    method: "POST",
    body: { message: "Question" },
  });

  assert.equal(result.response.status, 200);
  assert.deepEqual(result.data, { reply: "Gemini answer" });
  assert.equal(JSON.stringify(result.data).includes("worker-secret"), false);
  assert.equal(receivedKey, "worker-secret");
});

test("Gemini model configuration uses a safe default for missing or invalid values", () => {
  assert.equal(resolveGeminiModel({}), "gemini-3.5-flash-lite");
  assert.equal(resolveGeminiModel({ GEMINI_MODEL: "  " }), "gemini-3.5-flash-lite");
  assert.equal(resolveGeminiModel({ GEMINI_MODEL: "invalid model name" }), "gemini-3.5-flash-lite");
  assert.equal(resolveGeminiModel({ GEMINI_MODEL: "gemini-2.5-flash" }), "gemini-2.5-flash");
});

test("workspace imports retain IDs, relationships, and one-time semantics", async (t) => {
  const db = createD1();
  t.after(() => db.close());
  const api = client(db);

  await registerUser(
  api,
  "import@test.com",
  "Import Tester"
);

  const imported = await api.request("/workspace/import", {
    method: "POST",
    body: {
      projects: [{ id: 21, name: "Imported project", category: "Work", priority: "High" }],
      tasks: [{ id: 22, title: "Imported task", project: "Imported project", completed: false }],
      notes: [{ id: 23, title: "Imported note" }],
      areas: [],
      resources: [],
      messages: [{ type: "user", text: "Saved question" }],
      settings: { profile: "Saved profile", theme: "light" },
    },
  });
  assert.deepEqual(imported.data, { imported: true });

  const workspace = (await api.request("/workspace")).data;
  assert.equal(workspace.projects[0].id, 21);
  assert.equal(workspace.tasks[0].projectId, 21);
  assert.equal(workspace.tasks[0].project, "Imported project");
  assert.equal(workspace.settings.profile, "Saved profile");
  assert.equal(workspace.messages[0].text, "Saved question");

  assert.deepEqual((await api.request("/workspace/import", {
    method: "POST",
    body: {
      projects: [], tasks: [], notes: [], areas: [], resources: [], messages: [],
    },
  })).data, { imported: false, reason: "database_not_empty" });

  const failedReset = await api.request("/workspace/reset", {
    method: "POST",
    body: {
      projects: [],
      tasks: [{ title: "Orphan task", project: "Missing project" }],
      notes: [],
      areas: [],
      resources: [],
    },
  });
  assert.equal(failedReset.response.status, 400);
  assert.equal((await api.request("/projects")).data[0].name, "Imported project");

  const reset = await api.request("/workspace/reset", {
    method: "POST",
    body: {
      projects: [{ id: 1, name: "Reset project", category: "Work", priority: "Medium" }],
      tasks: [{ id: 1, title: "Reset task", project: "Reset project", completed: false }],
      notes: [],
      areas: [],
      resources: [],
    },
  });
  assert.equal(reset.data.projects[0].name, "Reset project");
  assert.equal(reset.data.tasks[0].project, "Reset project");
  assert.deepEqual(reset.data.messages, []);
});







test("users cannot access or delete each other's workspace data", async (t) => {
  const db = createD1();
  t.after(() => db.close());

  const userA = client(db);
  const userB = client(db);

  await registerUser(userA, "usera@test.com", "User A");
  await registerUser(userB, "userb@test.com", "User B");

  // User A creates a project.
  const projectA = await userA.request("/projects", {
    method: "POST",
    body: {
      name: "User A Project",
      category: "Personal",
      priority: "High",
    },
  });

  assert.equal(projectA.response.status, 201);

  // User B creates a separate project.
  const projectB = await userB.request("/projects", {
    method: "POST",
    body: {
      name: "User B Project",
      category: "Work",
      priority: "Medium",
    },
  });

  assert.equal(projectB.response.status, 201);

  // Each user should see only their own project.
  const projectsA = await userA.request("/projects");
  const projectsB = await userB.request("/projects");

  assert.deepEqual(
    projectsA.data.map((project) => project.name),
    ["User A Project"]
  );

  assert.deepEqual(
    projectsB.data.map((project) => project.name),
    ["User B Project"]
  );

  // Reset User A's workspace.
  const reset = await userA.request("/workspace/reset", {
    method: "POST",
    body: {
      projects: [],
      tasks: [],
      notes: [],
      areas: [],
      resources: [],
    },
  });

  assert.equal(reset.response.status, 200);

  // User B's project must still exist.
  const projectsBAfterReset = await userB.request("/projects");

  assert.deepEqual(
    projectsBAfterReset.data.map((project) => project.name),
    ["User B Project"]
  );
});



test("workspace imports remap ID collisions without breaking project-task relationships", async (t) => {
  const db = createD1();
  t.after(() => db.close());

  const userA = client(db);
  const userB = client(db);

  await registerUser(userA, "collisiona@test.com", "Collision A");
  await registerUser(userB, "collisionb@test.com", "Collision B");

  const firstImport = await userA.request("/workspace/import", {
    method: "POST",
    body: {
      projects: [
        {
          id: 31,
          name: "User A Project",
          category: "Work",
          priority: "High",
        },
      ],
      tasks: [
        {
          id: 41,
          title: "User A Task",
          projectId: 31,
          completed: false,
        },
      ],
      notes: [],
      areas: [],
      resources: [],
      messages: [],
    },
  });

  assert.deepEqual(firstImport.data, { imported: true });

  const secondImport = await userB.request("/workspace/import", {
    method: "POST",
    body: {
      projects: [
        {
          id: 31,
          name: "User B Project",
          category: "Work",
          priority: "Medium",
        },
      ],
      tasks: [
        {
          id: 41,
          title: "User B Task",
          projectId: 31,
          completed: false,
        },
      ],
      notes: [],
      areas: [],
      resources: [],
      messages: [],
    },
  });

  assert.deepEqual(secondImport.data, { imported: true });

  const workspaceA = (await userA.request("/workspace")).data;
  const workspaceB = (await userB.request("/workspace")).data;

  assert.equal(workspaceA.projects[0].id, 31);
  assert.equal(workspaceA.tasks[0].id, 41);
  assert.equal(workspaceA.tasks[0].projectId, 31);

  assert.notEqual(workspaceB.projects[0].id, 31);
  assert.notEqual(workspaceB.tasks[0].id, 41);
  assert.equal(
    workspaceB.tasks[0].projectId,
    workspaceB.projects[0].id
  );
  assert.equal(workspaceB.tasks[0].project, "User B Project");

  assert.equal(workspaceA.projects[0].name, "User A Project");
  assert.equal(workspaceB.projects[0].name, "User B Project");
});



test("workspace import rejects duplicate IDs within the same payload", async (t) => {
  const db = createD1();
  t.after(() => db.close());

  const api = client(db);

  await registerUser(api, "duplicate@test.com", "Duplicate Tester");

  const result = await api.request("/workspace/import", {
    method: "POST",
    body: {
      projects: [
        {
          id: 51,
          name: "First Project",
          category: "Work",
          priority: "High",
        },
        {
          id: 51,
          name: "Duplicate Project",
          category: "Work",
          priority: "Low",
        },
      ],
      tasks: [],
      notes: [],
      areas: [],
      resources: [],
      messages: [],
    },
  });

  assert.equal(result.response.status, 400);

  const workspace = (await api.request("/workspace")).data;

  assert.equal(workspace.projects.length, 0);
});



test("failed import lock acquisition does not mark workspace import complete", async (t) => {
  const db = createD1();
  t.after(() => db.close());

  const api = client(db);

  const user = await registerUser(
    api,
    "lock@test.com",
    "Lock Tester"
  );

  const lockToken = "another-import-is-running";

  // Simulate another import already holding the lock.
  await db.prepare(`
    INSERT INTO user_workspace_meta (user_id, key, value)
    VALUES (?, 'initial_import_lock', ?)
  `).bind(user.id, lockToken).run();

  const result = await api.request("/workspace/import", {
    method: "POST",
    body: {
      projects: [
        {
          id: 61,
          name: "Locked Project",
          category: "Work",
          priority: "High",
        },
      ],
      tasks: [],
      notes: [],
      areas: [],
      resources: [],
      messages: [],
    },
  });

  assert.deepEqual(result.data, {
    imported: false,
    reason: "database_not_empty",
  });

  const meta = await db.prepare(`
    SELECT value
    FROM user_workspace_meta
    WHERE user_id = ? AND key = 'initial_import_complete'
  `).bind(user.id).first();

  assert.equal(meta, null);

  const workspace = (await api.request("/workspace")).data;

  assert.equal(workspace.projects.length, 0);

  // Release the simulated lock.
  await db.prepare(`
    DELETE FROM user_workspace_meta
    WHERE user_id = ? AND key = 'initial_import_lock'
  `).bind(user.id).run();

  // The next import should succeed.
  const retry = await api.request("/workspace/import", {
    method: "POST",
    body: {
      projects: [
        {
          id: 62,
          name: "Retry Project",
          category: "Work",
          priority: "High",
        },
      ],
      tasks: [],
      notes: [],
      areas: [],
      resources: [],
      messages: [],
    },
  });

  assert.deepEqual(retry.data, { imported: true });
});




test("first registered user claims legacy workspace and later users receive empty workspaces", async (t) => {
  const db = createD1();
  t.after(() => db.close());

  // Seed records that existed before authentication was introduced.
  await db.prepare(`
    INSERT INTO projects (id, name, category, priority)
    VALUES (101, 'Legacy Project', 'Work', 'High')
  `).run();

  await db.prepare(`
    INSERT INTO tasks (id, title, project_id)
    VALUES (102, 'Legacy Task', 101)
  `).run();

  await db.prepare(`
    INSERT INTO notes (id, title, content)
    VALUES (103, 'Legacy Note', 'Existing workspace note')
  `).run();

  await db.prepare(`
    INSERT INTO areas (id, name)
    VALUES (104, 'Legacy Area')
  `).run();

  await db.prepare(`
    INSERT INTO resources (id, title, url)
    VALUES (105, 'Legacy Resource', 'https://example.com')
  `).run();

  await db.prepare(`
    INSERT INTO qassist_conversations (id, title)
    VALUES (106, 'Legacy Conversation')
  `).run();

  await db.prepare(`
    INSERT INTO qassist_messages (conversation_id, role, text)
    VALUES (106, 'user', 'Legacy question')
  `).run();

  await db.prepare(`
    INSERT INTO user_settings (id, profile, theme)
    VALUES (1, 'Legacy Profile', 'light')
  `).run();

  await db.prepare(`
  INSERT INTO workspace_meta (key, value)
  VALUES ('initial_import_complete', 'true')
`).run();

  const firstUser = client(db);
  const secondUser = client(db);

  const userA = await registerUser(
    firstUser,
    "legacy-first@test.com",
    "First User"
  );

  const workspaceA = (await firstUser.request("/workspace")).data;

  assert.equal(workspaceA.projects.length, 1);
  assert.equal(workspaceA.projects[0].name, "Legacy Project");
  assert.equal(workspaceA.tasks.length, 1);
  assert.equal(workspaceA.tasks[0].projectId, 101);
  assert.equal(workspaceA.notes.length, 1);
  assert.equal(workspaceA.areas.length, 1);
  assert.equal(workspaceA.resources.length, 1);
  assert.equal(workspaceA.messages.length, 1);
  assert.equal(workspaceA.messages[0].text, "Legacy question");
  assert.equal(workspaceA.settings.profile, "Legacy Profile");
  assert.equal(workspaceA.settings.theme, "light");

  const claim = await db.prepare(`
    SELECT claimed_by_user_id
    FROM legacy_workspace_claim
    WHERE id = 1
  `).first();

  assert.equal(claim.claimed_by_user_id, userA.id);
  const firstUserMeta = await db.prepare(`
  SELECT value
  FROM user_workspace_meta
  WHERE user_id = ? AND key = 'initial_import_complete'
`).bind(userA.id).first();

assert.equal(firstUserMeta.value, "true");

  await registerUser(
    secondUser,
    "legacy-second@test.com",
    "Second User"
  );

  const workspaceB = (await secondUser.request("/workspace")).data;

  assert.equal(workspaceB.projects.length, 0);
  assert.equal(workspaceB.tasks.length, 0);
  assert.equal(workspaceB.notes.length, 0);
  assert.equal(workspaceB.areas.length, 0);
  assert.equal(workspaceB.resources.length, 0);
  assert.equal(workspaceB.messages.length, 0);

  // Verify the second user did not inherit the first user's metadata.
const secondUserMeta = await db.prepare(`
  SELECT value
  FROM user_workspace_meta
  WHERE user_id = ? AND key = 'initial_import_complete'
`).bind(2).first();

assert.equal(secondUserMeta, null);

});



test("authentication supports logout, protected routes, login, and invalid passwords", async (t) => {
  const db = createD1();
  t.after(() => db.close());

  const api = client(db);

  // 1. Register a user.
  await registerUser(
    api,
    "auth-lifecycle@test.com",
    "Auth Tester",
    "StrongPass123!"
  );

  // 2. Confirm the user can access the protected workspace.
  const beforeLogout = await api.request("/workspace");
  assert.equal(beforeLogout.response.status, 200);

  // 3. Log out.
  const logout = await api.request("/auth/logout", {
    method: "POST",
  });

  assert.equal(logout.response.status, 200);

  // 4. Confirm the protected workspace is no longer accessible.
  const afterLogout = await api.request("/workspace");
  assert.equal(afterLogout.response.status, 401);

  // 5. Log in again with the correct password.
  const login = await api.request("/auth/login", {
    method: "POST",
    body: {
      email: "auth-lifecycle@test.com",
      password: "StrongPass123!",
    },
  });

  assert.equal(login.response.status, 200);
  assert.ok(login.response.headers.get("Set-Cookie"));

  // 6. Confirm workspace access is restored.
  const afterLogin = await api.request("/workspace");
  assert.equal(afterLogin.response.status, 200);

  // 7. Confirm an incorrect password is rejected.
  const invalidLogin = await api.request("/auth/login", {
    method: "POST",
    body: {
      email: "auth-lifecycle@test.com",
      password: "WrongPassword123!",
    },
  });

  assert.equal(invalidLogin.response.status, 401);
});



test("users cannot update or delete another user's project", async (t) => {
  const db = createD1();
  t.after(() => db.close());

  const userA = client(db);
  const userB = client(db);

  await registerUser(userA, "project-owner@test.com", "Project Owner");
  await registerUser(userB, "project-attacker@test.com", "Other User");

  // User A creates a project.
  const created = await userA.request("/projects", {
    method: "POST",
    body: {
      name: "Private Project",
      category: "Work",
      priority: "High",
    },
  });

  assert.equal(created.response.status, 201);

  const projectId = created.data.id;

  // User B attempts to update User A's project.
  const updateAttempt = await userB.request(`/projects/${projectId}`, {
    method: "PUT",
    body: {
      name: "Unauthorized Update",
      category: "Work",
      priority: "Low",
    },
  });

  assert.equal(updateAttempt.response.status, 404);

  // User B attempts to delete User A's project.
  const deleteAttempt = await userB.request(`/projects/${projectId}`, {
    method: "DELETE",
  });

  assert.equal(deleteAttempt.response.status, 404);

  // Confirm User A's project remains unchanged.
  const ownerProjects = await userA.request("/projects");

  assert.equal(ownerProjects.data.length, 1);
  assert.equal(ownerProjects.data[0].name, "Private Project");
});




test("users cannot update or delete another user's task", async (t) => {
  const db = createD1();
  t.after(() => db.close());

  const userA = client(db);
  const userB = client(db);

  await registerUser(userA, "task-owner@test.com", "Task Owner");
  await registerUser(userB, "task-attacker@test.com", "Other User");

  // User A creates a project.
  const project = await userA.request("/projects", {
    method: "POST",
    body: {
      name: "Owner Project",
      category: "Work",
      priority: "High",
    },
  });

  assert.equal(project.response.status, 201);

  // User A creates a task.
  const task = await userA.request("/tasks", {
    method: "POST",
    body: {
      title: "Private Task",
      projectId: project.data.id,
    },
  });

  assert.equal(task.response.status, 201);

  // User B attempts to update User A's task.
  const updateAttempt = await userB.request(`/tasks/${task.data.id}`, {
    method: "PUT",
    body: {
      title: "Unauthorized Task Update",
    },
  });

  assert.equal(updateAttempt.response.status, 404);

  // User B attempts to delete User A's task.
  const deleteAttempt = await userB.request(`/tasks/${task.data.id}`, {
    method: "DELETE",
  });

  assert.equal(deleteAttempt.response.status, 404);

  // User B attempts to create a task under User A's project.
  const foreignProjectTask = await userB.request("/tasks", {
    method: "POST",
    body: {
      title: "Unauthorized Linked Task",
      projectId: project.data.id,
    },
  });

 // assert.equal(foreignProjectTask.response.status, 404);

  // A foreign project is not available to this user.
assert.equal(foreignProjectTask.response.status, 400);

  // Confirm User A's task remains unchanged.
  const ownerTasks = await userA.request("/tasks");

  assert.equal(ownerTasks.data.length, 1);
  assert.equal(ownerTasks.data[0].title, "Private Task");
});


test("users cannot update or delete another user's note", async (t) => {
  const db = createD1();
  t.after(() => db.close());

  const userA = client(db);
  const userB = client(db);

  await registerUser(userA, "note-owner@test.com", "Note Owner");
  await registerUser(userB, "note-attacker@test.com", "Other User");

  const note = await userA.request("/notes", {
    method: "POST",
    body: { title: "Private Note", content: "Owner's content" },
  });

  assert.equal(note.response.status, 201);

  const update = await userB.request(`/notes/${note.data.id}`, {
    method: "PUT",
    body: { title: "Unauthorized Update" },
  });

  assert.equal(update.response.status, 404);

  const deletion = await userB.request(`/notes/${note.data.id}`, {
    method: "DELETE",
  });

  assert.equal(deletion.response.status, 404);

  const ownerNotes = await userA.request("/notes");

  assert.equal(ownerNotes.data.length, 1);
  assert.equal(ownerNotes.data[0].title, "Private Note");
});

test("users cannot update or delete another user's area", async (t) => {
  const db = createD1();
  t.after(() => db.close());

  const userA = client(db);
  const userB = client(db);

  await registerUser(userA, "area-owner@test.com", "Area Owner");
  await registerUser(userB, "area-attacker@test.com", "Other User");

  const area = await userA.request("/areas", {
    method: "POST",
    body: { name: "Private Area" },
  });

  assert.equal(area.response.status, 201);

  const update = await userB.request(`/areas/${area.data.id}`, {
    method: "PUT",
    body: { name: "Unauthorized Update" },
  });

  assert.equal(update.response.status, 404);

  const deletion = await userB.request(`/areas/${area.data.id}`, {
    method: "DELETE",
  });

  assert.equal(deletion.response.status, 404);

  const ownerAreas = await userA.request("/areas");

  assert.equal(ownerAreas.data.length, 1);
  assert.equal(ownerAreas.data[0].name, "Private Area");
});

test("users cannot update or delete another user's resource", async (t) => {
  const db = createD1();
  t.after(() => db.close());

  const userA = client(db);
  const userB = client(db);

  await registerUser(userA, "resource-owner@test.com", "Resource Owner");
  await registerUser(userB, "resource-attacker@test.com", "Other User");

  const resource = await userA.request("/resources", {
    method: "POST",
    body: {
      title: "Private Resource",
      url: "https://example.com",
    },
  });

  assert.equal(resource.response.status, 201);

  const update = await userB.request(`/resources/${resource.data.id}`, {
    method: "PUT",
    body: {
      title: "Unauthorized Update",
      url: "https://example.org",
    },
  });

  assert.equal(update.response.status, 404);

  const deletion = await userB.request(`/resources/${resource.data.id}`, {
    method: "DELETE",
  });

  assert.equal(deletion.response.status, 404);

  const ownerResources = await userA.request("/resources");

  assert.equal(ownerResources.data.length, 1);
  assert.equal(ownerResources.data[0].title, "Private Resource");
});

test("auth endpoints return valid JSON errors, conditional Secure cookies, and handle exceptions", async (t) => {
  const db = createD1();
  t.after(() => db.close());

  const api = client(db);

  // Register a user.
  const firstReg = await api.request("/auth/register", {
    method: "POST",
    body: {
      email: "json-test@example.com",
      displayName: "JSON Tester",
      password: "StrongPassword123!",
    },
  });
  assert.equal(firstReg.response.status, 201);

  const httpsCookie = firstReg.response.headers.get("Set-Cookie") || "";
  assert.match(httpsCookie, /HttpOnly/);
  assert.match(httpsCookie, /SameSite=Lax/);
  assert.match(httpsCookie, /Max-Age=604800/);
  assert.match(httpsCookie, /Secure/);

  // Duplicate email returns 409 JSON error.
  const duplicateReg = await api.request("/auth/register", {
    method: "POST",
    body: {
      email: "JSON-TEST@example.com",
      displayName: "Duplicate",
      password: "StrongPassword123!",
    },
  });
  assert.equal(duplicateReg.response.status, 409);
  assert.equal(duplicateReg.data.error, "An account with this email already exists.");

  // Unknown email returns 401 JSON error.
  const unknownLogin = await api.request("/auth/login", {
    method: "POST",
    body: {
      email: "nobody@example.com",
      password: "StrongPassword123!",
    },
  });
  assert.equal(unknownLogin.response.status, 401);
  assert.equal(unknownLogin.data.error, "Email or password is incorrect.");

  // Local HTTP request should not set Secure cookie so localhost/http clients can store it.
  const httpLoginResponse = await handleRequest(
    new Request("http://127.0.0.1:8787/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "json-test@example.com",
        password: "StrongPassword123!",
      }),
    }),
    { DB: db },
  );
  assert.equal(httpLoginResponse.status, 200);
  const httpCookie = httpLoginResponse.headers.get("Set-Cookie") || "";
  assert.match(httpCookie, /rf_session=/);
  assert.match(httpCookie, /HttpOnly/);
  assert.equal(/;\s*Secure\b/i.test(httpCookie), false);

  // Malformed JSON request body returns 400 JSON error.
  const malformedRequest = new Request("https://researchflow.test/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{not-json",
  });
  const malformedResponse = await handleRequest(malformedRequest, { DB: db });
  assert.equal(malformedResponse.status, 400);
  assert.deepEqual(await malformedResponse.json(), {
    error: "Request body must be valid JSON.",
  });

  // Unexpected missing DB binding returns 500 JSON error.
  const brokenResponse = await handleRequest(
    new Request("https://researchflow.test/api/auth/me"),
    {},
  );
  assert.equal(brokenResponse.status, 500);
  assert.deepEqual(await brokenResponse.json(), {
    error: "An unexpected server error occurred.",
  });
});

test("users, sessions, and workspace data persist across file-backed database restarts", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "rf-d1-restart-"));
  const dbPath = path.join(tempDir, "researchflow.sqlite");
  let db1;
  let db2;

  try {
    // 1. Initial server instance: register user and save workspace project.
    db1 = createD1(dbPath, { applyMigrations: true });
    const api1 = client(db1);

    const registered = await registerUser(
      api1,
      "restart@example.com",
      "Restart User",
      "RestartPass123!",
    );
    assert.equal(registered.email, "restart@example.com");

    const createdProject = await api1.request("/projects", {
      method: "POST",
      body: {
        name: "Persisted Project",
        category: "Work",
        priority: "High",
      },
    });
    assert.equal(createdProject.response.status, 201);
    db1.close();
    db1 = null;

    // 2. Restarted server instance: reopen the same SQLite database without re-running migrations.
    db2 = createD1(dbPath, { applyMigrations: false });

    const freshClient = client(db2);
    const login = await freshClient.request("/auth/login", {
      method: "POST",
      body: {
        email: "restart@example.com",
        password: "RestartPass123!",
      },
    });
    assert.equal(login.response.status, 200);
    assert.equal(login.data.user.email, "restart@example.com");

    const me = await freshClient.request("/auth/me");
    assert.equal(me.response.status, 200);
    assert.equal(me.data.user.email, "restart@example.com");

    const workspace = await freshClient.request("/workspace");
    assert.equal(workspace.response.status, 200);
    assert.equal(workspace.data.projects.length, 1);
    assert.equal(workspace.data.projects[0].name, "Persisted Project");

    // 3. Logout and confirm protected routes reject requests.
    const logout = await freshClient.request("/auth/logout", { method: "POST" });
    assert.equal(logout.response.status, 200);

    const rejected = await freshClient.request("/workspace");
    assert.equal(rejected.response.status, 401);
  } finally {
    db1?.close();
    db2?.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("expired sessions are rejected, cleared from cookies, and purged on subsequent login", async (t) => {
  const db = createD1();
  t.after(() => db.close());

  const api = client(db);
  const user = await registerUser(api, "expired@example.com", "Expired User", "ValidPass123!");

  // Force the session to be expired.
  await db.prepare("UPDATE sessions SET expires_at = ? WHERE user_id = ?")
    .bind("2020-01-01T00:00:00.000Z", user.id)
    .run();

  const expiredMe = await api.request("/auth/me");
  assert.equal(expiredMe.response.status, 401);
  assert.match(expiredMe.response.headers.get("Set-Cookie") || "", /Max-Age=0/);

  const expiredWorkspace = await api.request("/workspace");
  assert.equal(expiredWorkspace.response.status, 401);

  // Logging in again creates a valid session and purges expired rows.
  const login = await api.request("/auth/login", {
    method: "POST",
    body: { email: "expired@example.com", password: "ValidPass123!" },
  });
  assert.equal(login.response.status, 200);

  const remainingSessions = await db.prepare("SELECT expires_at FROM sessions WHERE user_id = ?")
    .bind(user.id)
    .all();
  assert.equal(remainingSessions.results.length, 1);
  assert.ok(remainingSessions.results[0].expires_at > new Date().toISOString());
});

test("security controls enforce origin checks, security headers, method validation, payload limits, and safe errors", async (t) => {
  const db = createD1();
  t.after(() => db.close());

  const api = client(db);
  await registerUser(api, "security@example.com", "Security Tester", "SecurityPass123!");

  // Security headers on API responses.
  const health = await api.request("/health");
  assert.equal(health.response.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(health.response.headers.get("X-Frame-Options"), "DENY");
  assert.equal(health.response.headers.get("Referrer-Policy"), "strict-origin-when-cross-origin");
  assert.equal(health.response.headers.get("Cache-Control"), "no-store");

  // Unsupported HTTP methods return 405 JSON with Allow header.
  const wrongMethod = await handleRequest(
    new Request("https://researchflow.test/api/auth/login", { method: "GET" }),
    { DB: db },
  );
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.get("Allow"), "POST");
  assert.deepEqual(await wrongMethod.json(), { error: "Method not allowed." });

  // Cross-origin mutating requests are rejected with 403 JSON.
  const crossOrigin = await handleRequest(
    new Request("https://researchflow.test/api/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://evil.example",
      },
      body: JSON.stringify({ email: "security@example.com", password: "SecurityPass123!" }),
    }),
    { DB: db },
  );
  assert.equal(crossOrigin.status, 403);
  assert.deepEqual(await crossOrigin.json(), { error: "Cross-origin request rejected." });

  // Local Vite dev loopback origin is permitted against local Wrangler HTTP dev.
  const localProxyOrigin = await handleRequest(
    new Request("http://127.0.0.1:8787/api/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
      },
      body: JSON.stringify({ email: "security@example.com", password: "SecurityPass123!" }),
    }),
    { DB: db },
  );
  assert.equal(localProxyOrigin.status, 200);

  // Oversized JSON payloads (> 1MB) are rejected with 413 JSON.
  const oversized = await handleRequest(
    new Request("https://researchflow.test/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "security@example.com", password: "a".repeat(1100 * 1024) }),
    }),
    { DB: db },
  );
  assert.equal(oversized.status, 413);
  assert.deepEqual(await oversized.json(), { error: "Request payload is too large." });

  // All protected endpoints reject unauthenticated callers with 401.
  const anon = client(db);
  for (const [method, endpoint] of [
    ["GET", "/auth/me"],
    ["GET", "/workspace"],
    ["POST", "/workspace/import"],
    ["POST", "/workspace/reset"],
    ["GET", "/projects"],
    ["GET", "/tasks"],
    ["GET", "/notes"],
    ["GET", "/areas"],
    ["GET", "/resources"],
    ["GET", "/settings"],
    ["PUT", "/settings"],
    ["GET", "/messages"],
    ["DELETE", "/messages"],
    ["POST", "/chat"],
  ]) {
    const res = await anon.request(endpoint, { method });
    assert.equal(res.response.status, 401, `Expected 401 for ${method} ${endpoint}`);
  }
});

test("database errors do not leak internal schema details or leave partial user registrations", async () => {
  const failingDb = {
    prepare() {
      return {
        bind() {
          return this;
        },
        async first() {
          throw new Error("SQLITE_ERROR: secret internal table structure");
        },
        async all() {
          throw new Error("SQLITE_ERROR: secret internal table structure");
        },
        async run() {
          throw new Error("SQLITE_ERROR: secret internal table structure");
        },
      };
    },
    async batch() {
      throw new Error("SQLITE_ERROR: secret internal table structure");
    },
  };

  const response = await handleRequest(
    new Request("https://researchflow.test/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "user@example.com", password: "Password123!" }),
    }),
    { DB: failingDb },
  );
  assert.equal(response.status, 500);
  const body = await response.json();
  assert.deepEqual(body, { error: "An unexpected server error occurred." });
  assert.equal(JSON.stringify(body).includes("SQLITE_ERROR"), false);
});

test("password hashing uses Cloudflare-compatible 100,000 iterations while verifying legacy 600,000 hashes", async () => {
  const freshHash = await hashPassword("CloudflarePass123!");
  assert.match(freshHash, /^pbkdf2-sha256\$100000\$/);
  assert.equal(await verifyPassword("CloudflarePass123!", freshHash), true);
  assert.equal(await verifyPassword("WrongPass123!", freshHash), false);

  // Build a legacy 600,000-iteration hash and verify backward compatibility.
  const salt = new Uint8Array(16).fill(7);
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode("LegacyPass123!"),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256" },
    key,
    256,
  );
  const b64u = (bytes) =>
    btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
  const legacyHash = `pbkdf2-sha256$600000$${b64u(salt)}$${b64u(new Uint8Array(bits))}`;
  assert.equal(await verifyPassword("LegacyPass123!", legacyHash), true);
});

test("QAssist manages multiple conversations, renames, deletes, and isolates conversations between users", async (t) => {
  const db = createD1();
  t.after(() => db.close());

  const userA = client(db, {}, { generateAIResponse: async (msg) => `A-Reply: ${msg}` });
  const userB = client(db, {}, { generateAIResponse: async (msg) => `B-Reply: ${msg}` });

  await registerUser(userA, "qassist-a@example.com", "User A");
  await registerUser(userB, "qassist-b@example.com", "User B");

  // Create a new conversation explicitly.
  const createdConv = await userA.request("/conversations", {
    method: "POST",
    body: { title: "New Chat" },
  });
  assert.equal(createdConv.response.status, 201);
  const conv1Id = createdConv.data.id;

  // Send first message into conv1; title auto-updates from first message.
  const chat1 = await userA.request("/chat", {
    method: "POST",
    body: {
      message: "How do React hooks work?",
      conversationId: conv1Id,
      includeConversation: true,
    },
  });
  assert.equal(chat1.response.status, 200);
  assert.equal(chat1.data.conversationId, conv1Id);
  assert.equal(chat1.data.conversation.title, "How do React hooks work?");
  assert.equal(chat1.data.conversation.messageCount, 2);

  // Create a second conversation via newConversation flag.
  const chat2 = await userA.request("/chat", {
    method: "POST",
    body: {
      message: "Summarize my pending tasks",
      newConversation: true,
      includeConversation: true,
    },
  });
  assert.equal(chat2.response.status, 200);
  const conv2Id = chat2.data.conversationId;
  assert.notEqual(conv2Id, conv1Id);

  // List conversations and reopen conv1.
  const listA = await userA.request("/conversations");
  assert.equal(listA.response.status, 200);
  assert.equal(listA.data.length, 2);

  const reopened1 = await userA.request(`/conversations/${conv1Id}`);
  assert.equal(reopened1.response.status, 200);
  assert.equal(reopened1.data.messages.length, 2);
  assert.equal(reopened1.data.messages[0].text, "How do React hooks work?");

  // Rename conv1.
  const renamed = await userA.request(`/conversations/${conv1Id}`, {
    method: "PUT",
    body: { title: "React Hooks Study" },
  });
  assert.equal(renamed.response.status, 200);
  assert.equal(renamed.data.title, "React Hooks Study");

  // User B cannot view, rename, delete, or post into User A's conversation.
  assert.equal((await userB.request(`/conversations/${conv1Id}`)).response.status, 404);
  assert.equal(
    (await userB.request(`/conversations/${conv1Id}`, { method: "PUT", body: { title: "Hijack" } })).response.status,
    404,
  );
  assert.equal((await userB.request(`/conversations/${conv1Id}`, { method: "DELETE" })).response.status, 404);
  assert.equal(
    (await userB.request("/chat", { method: "POST", body: { message: "Hijack", conversationId: conv1Id } })).response.status,
    404,
  );

  // Delete conv1 and confirm it's removed.
  const deleted = await userA.request(`/conversations/${conv1Id}`, { method: "DELETE" });
  assert.equal(deleted.response.status, 204);
  assert.equal((await userA.request(`/conversations/${conv1Id}`)).response.status, 404);

  const listAfterDelete = await userA.request("/conversations");
  assert.equal(listAfterDelete.data.length, 1);
  assert.equal(listAfterDelete.data[0].id, conv2Id);
});

test("QAssist injects only relevant, user-scoped workspace context and respects GEMINI_MODEL and error handling", async (t) => {
  const db = createD1();
  t.after(() => db.close());

  let capturedUrl = "";
  let capturedPrompt = "";
  let mockMode = "ok";

  const apiA = client(
    db,
    { GEMINI_API_KEY: "super-secret-gemini-key", GEMINI_MODEL: "gemini-2.5-flash" },
    {
      fetchImpl: async (url, init) => {
        capturedUrl = url;
        capturedPrompt = JSON.parse(init.body).contents[0].parts[0].text;
        if (mockMode === "429") {
          return new Response("rate limited", { status: 429 });
        }
        if (mockMode === "404") {
          return new Response("not found", { status: 404 });
        }
        if (mockMode === "network") {
          throw new TypeError("fetch failed");
        }
        return Response.json({
          candidates: [{ content: { parts: [{ text: "Workspace-aware answer" }] } }],
        });
      },
    },
  );
  const apiB = client(db);

  await registerUser(apiA, "ctx-a@example.com", "Alice");
  await registerUser(apiB, "ctx-b@example.com", "Bob");

  // Seed Alice's workspace.
  const alphaProject = (await apiA.request("/projects", {
    method: "POST",
    body: { name: "Alpha Launch", category: "Work", priority: "High" },
  })).data;
  await apiA.request("/tasks", {
    method: "POST",
    body: { title: "Write Alpha API tests", projectId: alphaProject.id, completed: false },
  });
  await apiA.request("/notes", {
    method: "POST",
    body: { title: "Cooking Recipe", content: "Pasta with basil sauce" },
  });

  // Seed Bob's workspace (must never appear in Alice's prompt).
  const bobProject = (await apiB.request("/projects", {
    method: "POST",
    body: { name: "Bob Top Secret Project", category: "Work", priority: "High" },
  })).data;
  await apiB.request("/tasks", {
    method: "POST",
    body: { title: "Bob Private Task", projectId: bobProject.id, completed: false },
  });

  // 1. Workspace-specific question includes Alpha Launch & pending task, excludes unrelated Cooking Recipe & Bob's data.
  const wsChat = await apiA.request("/chat", {
    method: "POST",
    body: { message: "What tasks are pending for Alpha?", newConversation: true, includeConversation: true },
  });
  assert.equal(wsChat.response.status, 200);
  assert.match(capturedUrl, /models\/gemini-2\.5-flash:generateContent$/);
  assert.equal(capturedPrompt.includes("Alpha Launch"), true);
  assert.equal(capturedPrompt.includes("Write Alpha API tests"), true);
  assert.equal(capturedPrompt.includes("Cooking Recipe"), false);
  assert.equal(capturedPrompt.includes("Bob Top Secret Project"), false);
  assert.equal(capturedPrompt.includes("Bob Private Task"), false);
  assert.equal(capturedPrompt.includes("ctx-a@example.com"), false);

  // 2. General question does not inject workspace context.
  await apiA.request("/chat", {
    method: "POST",
    body: { message: "What is HTTP status 204?", conversationId: wsChat.data.conversationId },
  });
  assert.equal(capturedPrompt.includes("Relevant User Workspace Context:"), false);

  // 3. Rate limit (429) and unavailable model (404) do not leak API key or save duplicate error messages.
  mockMode = "429";
  const rateLimited = await apiA.request("/chat", {
    method: "POST",
    body: { message: "Retry check", conversationId: wsChat.data.conversationId },
  });
  assert.equal(rateLimited.response.status, 429);
  assert.match(rateLimited.data.error, /rate-limited/i);
  assert.equal(JSON.stringify(rateLimited.data).includes("super-secret-gemini-key"), false);

  mockMode = "404";
  const modelError = await apiA.request("/chat", {
    method: "POST",
    body: { message: "Model check", conversationId: wsChat.data.conversationId },
  });
  assert.equal(modelError.response.status, 503);
  assert.match(modelError.data.error, /GEMINI_MODEL/i);
  assert.equal(JSON.stringify(modelError.data).includes("super-secret-gemini-key"), false);

  // Failed turns must not pollute saved conversation messages.
  const convAfterErrors = await apiA.request(`/conversations/${wsChat.data.conversationId}`);
  assert.equal(convAfterErrors.data.messages.length, 4);
});

test("QAssist selects relevant records across workspace categories", async (t) => {
  const db = createD1();
  t.after(() => db.close());

  let capturedPrompt = "";
  const userA = client(
    db,
    { GEMINI_API_KEY: "test-key" },
    {
      fetchImpl: async (_url, init) => {
        capturedPrompt = JSON.parse(init.body).contents[0].parts[0].text;
        return Response.json({
          candidates: [{ content: { parts: [{ text: "Mock answer" }] } }],
        });
      },
    },
  );
  const userB = client(db);

  await registerUser(userA, "context-owner@example.com", "Context Owner");
  await registerUser(userB, "context-other@example.com", "Other User");

  const alpha = (await userA.request("/projects", {
    method: "POST",
    body: { name: "Alpha Launch", category: "Work", priority: "High" },
  })).data;
  const beta = (await userA.request("/projects", {
    method: "POST",
    body: { name: "Beta Migration", category: "Work", priority: "Medium" },
  })).data;
  await userA.request("/tasks", {
    method: "POST",
    body: { title: "Complete Alpha rollout", projectId: alpha.id, completed: false },
  });
  await userA.request("/tasks", {
    method: "POST",
    body: { title: "Alpha kickoff review", projectId: alpha.id, completed: true },
  });
  await userA.request("/tasks", {
    method: "POST",
    body: { title: "Complete Beta rollout", projectId: beta.id, completed: false },
  });
  await userA.request("/notes", {
    method: "POST",
    body: { title: "Release checklist", content: "Database migration readiness notes" },
  });
  await userA.request("/notes", {
    method: "POST",
    body: { title: "Weekend recipe", content: "Tomato and basil pasta" },
  });
  await userA.request("/areas", {
    method: "POST",
    body: { name: "Learning", description: "React and interface design" },
  });
  await userA.request("/areas", {
    method: "POST",
    body: { name: "Wellness", description: "Exercise and sleep routines" },
  });
  await userA.request("/resources", {
    method: "POST",
    body: { title: "React Documentation", url: "https://react.dev/?access_token=resource-secret#private", category: "Documentation" },
  });
  await userA.request("/resources", {
    method: "POST",
    body: { title: "CSS Reference", url: "https://developer.mozilla.org/en-US/docs/Web/CSS", category: "Documentation" },
  });
  const privateProject = (await userB.request("/projects", {
    method: "POST",
    body: { name: "Alpha Confidential", category: "Private", priority: "High" },
  })).data;

  async function ask(message) {
    return userA.request("/chat", {
      method: "POST",
      body: { message, newConversation: true, includeConversation: true },
    });
  }

  await ask("Summarize the Alpha Launch project");
  assert.match(capturedPrompt, /Alpha Launch/);
  assert.match(capturedPrompt, /Complete Alpha rollout/);
  assert.doesNotMatch(capturedPrompt, /Beta Migration|Complete Beta rollout|Release checklist|Weekend recipe|Learning|Wellness|React Documentation|CSS Reference|Alpha Confidential/);

  await ask("What tasks are pending for Alpha Launch?");
  assert.match(capturedPrompt, /Complete Alpha rollout/);
  assert.doesNotMatch(capturedPrompt, /Alpha kickoff review|Complete Beta rollout|Alpha Confidential/);

  await ask("Explain my note about the database migration");
  assert.match(capturedPrompt, /Release checklist/);
  assert.match(capturedPrompt, /Database migration readiness notes/);
  assert.doesNotMatch(capturedPrompt, /Weekend recipe|Learning|React Documentation|Alpha Confidential/);

  await ask("Tell me about my Learning area");
  assert.match(capturedPrompt, /Learning/);
  assert.match(capturedPrompt, /React and interface design/);
  assert.doesNotMatch(capturedPrompt, /Wellness|Release checklist|React Documentation|Alpha Confidential/);

  await ask("Find my React documentation resource");
  assert.match(capturedPrompt, /React Documentation/);
  assert.match(capturedPrompt, /https:\/\/react\.dev/);
  assert.doesNotMatch(capturedPrompt, /resource-secret|access_token|private/);
  assert.doesNotMatch(capturedPrompt, /CSS Reference|Wellness|Release checklist|Alpha Confidential/);

  await ask("Summarize my workspace");
  assert.match(capturedPrompt, /Alpha Launch/);
  assert.match(capturedPrompt, /Release checklist/);
  assert.match(capturedPrompt, /Learning/);
  assert.match(capturedPrompt, /React Documentation/);
  assert.doesNotMatch(capturedPrompt, /Alpha Confidential/);

  assert.ok(privateProject.id > 0);
});

test("QAssist does not persist failed new-chat attempts and handles timeout, network, upstream, and malformed responses", async (t) => {
  const db = createD1();
  t.after(() => db.close());

  let mode = "network";
  let attempts = 0;
  const api = client(
    db,
    { GEMINI_API_KEY: "test-key" },
    {
      fetchImpl: async (_url, init) => {
        attempts += 1;
        assert.ok(init.signal instanceof AbortSignal);
        if (mode === "network") {
          throw new TypeError("fetch failed");
        }
        if (mode === "timeout") {
          const error = new Error("request timed out");
          error.name = "TimeoutError";
          throw error;
        }
        if (mode === "upstream") {
          return new Response("temporarily unavailable", { status: 503 });
        }
        if (mode === "malformed") {
          return new Response("{invalid json", { status: 200 });
        }
        return Response.json({
          candidates: [{ content: { parts: [{ text: "Recovered answer" }] } }],
        });
      },
    },
  );

  await registerUser(api, "qassist-errors@example.com", "Error Tester");

  async function ask() {
    return api.request("/chat", {
      method: "POST",
      body: { message: "Initial question", newConversation: true, includeConversation: true },
    });
  }

  const networkError = await ask();
  assert.equal(networkError.response.status, 503);
  assert.match(networkError.data.error, /Unable to reach Gemini/i);
  assert.equal(attempts, 3);
  assert.equal((await api.request("/conversations")).data.length, 0);

  mode = "timeout";
  attempts = 0;
  const timeoutError = await ask();
  assert.equal(timeoutError.response.status, 504);
  assert.match(timeoutError.data.error, /timed out/i);
  assert.equal(attempts, 3);
  assert.equal((await api.request("/conversations")).data.length, 0);

  mode = "upstream";
  attempts = 0;
  const upstreamError = await ask();
  assert.equal(upstreamError.response.status, 503);
  assert.match(upstreamError.data.error, /Gemini request failed \(503\)/i);
  assert.equal(attempts, 3);
  assert.equal((await api.request("/conversations")).data.length, 0);

  mode = "malformed";
  attempts = 0;
  const malformedResponse = await ask();
  assert.equal(malformedResponse.response.status, 503);
  assert.match(malformedResponse.data.error, /temporarily unavailable/i);
  assert.equal(attempts, 1);
  assert.equal((await api.request("/conversations")).data.length, 0);
  assert.equal(JSON.stringify(malformedResponse.data).includes("test-key"), false);

  mode = "ok";
  attempts = 0;
  const recovered = await ask();
  assert.equal(recovered.response.status, 200);
  assert.equal(attempts, 1);
  const conversations = await api.request("/conversations");
  assert.equal(conversations.data.length, 1);
  const history = await api.request(`/conversations/${recovered.data.conversationId}`);
  assert.deepEqual(history.data.messages.map((message) => message.type), ["user", "assistant"]);
  assert.equal(history.data.messages[0].text, "Initial question");
  assert.equal(history.data.messages[1].text, "Recovered answer");

  const noKeyApi = client(db);
  await registerUser(noKeyApi, "qassist-no-key@example.com", "No Key Tester");
  const missingKey = await noKeyApi.request("/chat", {
    method: "POST",
    body: { message: "Configuration check", newConversation: true },
  });
  assert.equal(missingKey.response.status, 503);
  assert.match(missingKey.data.error, /GEMINI_API_KEY/);
  assert.equal((await noKeyApi.request("/conversations")).data.length, 0);
});

test("QAssist conversations and messages persist across file-backed database restarts", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "rf-qassist-restart-"));
  const dbPath = path.join(tempDir, "researchflow.sqlite");
  let db1;
  let db2;

  try {
    db1 = createD1(dbPath, { applyMigrations: true });
    const api1 = client(db1, {}, { generateAIResponse: async (msg) => `Saved: ${msg}` });
    await registerUser(api1, "chat-restart@example.com", "Chat Restarter", "RestartPass123!");

    const created = await api1.request("/chat", {
      method: "POST",
      body: { message: "Explain Cloudflare D1", newConversation: true, includeConversation: true },
    });
    assert.equal(created.response.status, 200);
    const convId = created.data.conversationId;
    db1.close();
    db1 = null;

    db2 = createD1(dbPath, { applyMigrations: false });
    const api2 = client(db2);
    const login = await api2.request("/auth/login", {
      method: "POST",
      body: { email: "chat-restart@example.com", password: "RestartPass123!" },
    });
    assert.equal(login.response.status, 200);

    const workspace = await api2.request("/workspace");
    assert.equal(workspace.data.conversations.length, 1);
    assert.equal(workspace.data.conversations[0].id, convId);
    assert.equal(workspace.data.conversations[0].title, "Explain Cloudflare D1");
    assert.equal(workspace.data.messages.length, 2);
    assert.equal(workspace.data.messages[1].text, "Saved: Explain Cloudflare D1");
  } finally {
    db1?.close();
    db2?.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});




