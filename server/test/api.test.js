
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const test = require("node:test");

const { createDatabase } = require("../database");
const { createApp } = require("../server");

async function startTestApi(databasePath, generateAIResponse) {
  const db = createDatabase(databasePath);
  const app = createApp({ db, generateAIResponse });
  const server = app.listen(0, "127.0.0.1");

  await once(server, "listening");

  const baseUrl = `http://127.0.0.1:${server.address().port}/api`;

  return {
    db,
    server,
    createClient() {
      let cookie = "";

      return {
        async request(route, {
          method = "GET",
          body,
          headers = {},
        } = {}) {
          const requestHeaders = { ...headers };

          if (body !== undefined) {
            requestHeaders["Content-Type"] = "application/json";
          }

          if (cookie) {
            requestHeaders.Cookie = cookie;
          }

          const response = await fetch(`${baseUrl}${route}`, {
            method,
            headers: requestHeaders,
            body: body === undefined
              ? undefined
              : JSON.stringify(body),
          });

          const setCookie = response.headers.get("set-cookie");

          if (setCookie) {
            cookie = setCookie.split(";")[0];
          }

          const data = response.status === 204
            ? null
            : await response.json();

          return { response, data };
        },
      };
    },
  };
}

async function closeServer(server) {
  if (!server.listening) return;

  await new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

function createTemporaryDirectory() {
  return fs.mkdtempSync(
    path.join(os.tmpdir(), "researchflow-auth-api-")
  );
}

test("registration, login, protected routes and logout work correctly", async (t) => {
  const directory = createTemporaryDirectory();
  const api = await startTestApi(
    path.join(directory, "workspace.sqlite"),
    async (message) => `Mock reply to: ${message}`
  );

  t.after(async () => {
    await closeServer(api.server);
    api.db.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  console.log("\nTEST 1: Authentication lifecycle");

  const anonymous = api.createClient();

  console.log("Checking public health endpoint...");

  const health = await anonymous.request("/health");

  assert.equal(health.response.status, 200);
  assert.deepEqual(health.data, {
    status: "ok",
    database: "connected",
  });

  console.log("SUCCESS: Public health endpoint works.");

  console.log("Checking protected route without login...");

  const denied = await anonymous.request("/workspace");

  assert.equal(denied.response.status, 401);

  console.log("SUCCESS: Anonymous workspace access denied.");

  console.log("Registering first user...");

  const userA = api.createClient();

  const registration = await userA.request("/auth/register", {
    method: "POST",
    body: {
      email: "user-a@example.com",
      displayName: "User A",
      password: "StrongTestPassword123!",
    },
  });

  assert.equal(registration.response.status, 201);
  assert.equal(registration.data.user.email, "user-a@example.com");
  assert.equal(registration.data.user.display_name, "User A");

  assert.match(
    registration.response.headers.get("set-cookie") || "",
    /rf_session=/
  );

  console.log("SUCCESS: Registration and session cookie work.");

  console.log("Checking authenticated identity...");

  const identity = await userA.request("/auth/me");

  assert.equal(identity.response.status, 200);
  assert.equal(identity.data.user.email, "user-a@example.com");

  console.log("SUCCESS: Authenticated identity verified.");

  console.log("Checking duplicate registration...");

  const duplicate = await anonymous.request("/auth/register", {
    method: "POST",
    body: {
      email: "user-a@example.com",
      displayName: "Duplicate",
      password: "AnotherPassword123!",
    },
  });

  assert.equal(duplicate.response.status, 409);

  console.log("SUCCESS: Duplicate account rejected.");

  console.log("Checking invalid login...");

  const invalidLogin = await anonymous.request("/auth/login", {
    method: "POST",
    body: {
      email: "user-a@example.com",
      password: "WrongPassword123!",
    },
  });

  assert.equal(invalidLogin.response.status, 401);

  console.log("SUCCESS: Invalid credentials rejected.");

  console.log("Checking valid login...");

  const loginClient = api.createClient();

  const login = await loginClient.request("/auth/login", {
    method: "POST",
    body: {
      email: "user-a@example.com",
      password: "StrongTestPassword123!",
    },
  });

  assert.equal(login.response.status, 200);
  assert.equal(login.data.user.email, "user-a@example.com");

  const loginIdentity = await loginClient.request("/auth/me");

  assert.equal(loginIdentity.response.status, 200);

  console.log("SUCCESS: Login creates a valid session.");

  console.log("Checking logout...");

  const logout = await loginClient.request("/auth/logout", {
    method: "POST",
  });

  assert.equal(logout.response.status, 200);
  assert.equal(logout.data.message, "Logged out successfully.");

  const afterLogout = await loginClient.request("/workspace");

  assert.equal(afterLogout.response.status, 401);

  console.log("SUCCESS: Logout invalidates the session.");
});

test("two users have separate projects, tasks and settings", async (t) => {
  const directory = createTemporaryDirectory();
  const api = await startTestApi(
    path.join(directory, "workspace.sqlite"),
    async (message) => `Mock reply to: ${message}`
  );

  t.after(async () => {
    await closeServer(api.server);
    api.db.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  console.log("\nTEST 2: Multi-user workspace isolation");

  const userA = api.createClient();
  const userB = api.createClient();

  console.log("Registering User A...");

  const registrationA = await userA.request("/auth/register", {
    method: "POST",
    body: {
      email: "owner-a@example.com",
      displayName: "Owner A",
      password: "StrongPasswordA123!",
    },
  });

  assert.equal(registrationA.response.status, 201);

  console.log("Registering User B...");

  const registrationB = await userB.request("/auth/register", {
    method: "POST",
    body: {
      email: "owner-b@example.com",
      displayName: "Owner B",
      password: "StrongPasswordB123!",
    },
  });

  assert.equal(registrationB.response.status, 201);

  console.log("SUCCESS: Both accounts registered.");

  console.log("Creating a project for User A...");

  const projectResponse = await userA.request("/projects", {
    method: "POST",
    body: {
      name: "Private User A Project",
      category: "Testing",
      priority: "High",
    },
  });

  assert.equal(projectResponse.response.status, 201);

  const project = projectResponse.data;

  console.log("Checking User B cannot see User A's project...");

  const userBProjects = await userB.request("/projects");

  assert.equal(userBProjects.response.status, 200);
  assert.equal(userBProjects.data.length, 0);

  console.log("SUCCESS: Projects are isolated.");

  console.log("Creating a task for User A...");

  const taskResponse = await userA.request("/tasks", {
    method: "POST",
    body: {
      title: "Private User A Task",
      projectId: project.id,
    },
  });

  assert.equal(taskResponse.response.status, 201);

  console.log("Checking User B cannot see User A's task...");

  const userBTasks = await userB.request("/tasks");

  assert.equal(userBTasks.response.status, 200);
  assert.equal(userBTasks.data.length, 0);

  console.log("SUCCESS: Tasks are isolated.");

  console.log("Checking User B cannot update User A's project...");

  const crossUserUpdate = await userB.request(
    `/projects/${project.id}`,
    {
      method: "PUT",
      body: {
        name: "Unauthorized Update",
        category: "Testing",
        priority: "Low",
      },
    }
  );

  assert.ok(
    [403, 404].includes(crossUserUpdate.response.status),
    `Expected 403 or 404, received ${crossUserUpdate.response.status}`
  );

  const userAProjectsAfter = await userA.request("/projects");

  assert.equal(
    userAProjectsAfter.data[0].name,
    "Private User A Project"
  );

  console.log("SUCCESS: Cross-user project update was rejected.");

  console.log("Checking separate user settings...");

  const settingsA = await userA.request("/settings");

  assert.equal(settingsA.response.status, 200);

  const updateSettingsA = await userA.request("/settings", {
    method: "PUT",
    body: {
      profile: "Private Profile A",
      theme: "light",
    },
  });

  assert.equal(updateSettingsA.response.status, 200);
  assert.equal(updateSettingsA.data.profile, "Private Profile A");

  const settingsB = await userB.request("/settings");

  assert.equal(settingsB.response.status, 200);
  assert.notEqual(settingsB.data.profile, "Private Profile A");

  assert.equal(settingsB.data.theme, "dark");

  console.log("SUCCESS: User settings are isolated.");

  console.log("Checking workspace API isolation...");

  const workspaceA = await userA.request("/workspace");
  const workspaceB = await userB.request("/workspace");

  assert.equal(workspaceA.data.projects.length, 1);
  assert.equal(workspaceB.data.projects.length, 0);

  assert.equal(workspaceA.data.tasks.length, 1);
  assert.equal(workspaceB.data.tasks.length, 0);

  console.log("SUCCESS: Workspace data is isolated.");
});

test("QAssist conversations and messages are isolated between users", async (t) => {
  const directory = createTemporaryDirectory();

  const api = await startTestApi(
    path.join(directory, "workspace.sqlite"),
    async (message) => `Mock reply to: ${message}`
  );

  t.after(async () => {
    await closeServer(api.server);
    api.db.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  console.log("\nTEST 3: QAssist isolation");

  const userA = api.createClient();
  const userB = api.createClient();

  const registrationA = await userA.request("/auth/register", {
    method: "POST",
    body: {
      email: "qassist-a@example.com",
      displayName: "QAssist A",
      password: "StrongPasswordA123!",
    },
  });

  const registrationB = await userB.request("/auth/register", {
    method: "POST",
    body: {
      email: "qassist-b@example.com",
      displayName: "QAssist B",
      password: "StrongPasswordB123!",
    },
  });

  assert.equal(registrationA.response.status, 201);
  assert.equal(registrationB.response.status, 201);

  console.log("Sending a message as User A...");

  const chat = await userA.request("/chat", {
    method: "POST",
    body: {
      message: "Private question from User A",
    },
  });

  assert.equal(chat.response.status, 200);
  assert.equal(
    chat.data.reply,
    "Mock reply to: Private question from User A"
  );

  const historyA = await userA.request("/messages");
  const historyB = await userB.request("/messages");

  assert.equal(historyA.response.status, 200);
  assert.equal(historyB.response.status, 200);

  assert.equal(historyA.data.length, 2);
  assert.equal(historyB.data.length, 0);

  assert.deepEqual(
    historyA.data.map((message) => message.type),
    ["user", "assistant"]
  );

  console.log("SUCCESS: QAssist messages are isolated.");
});

test("failed legacy QAssist requests do not create or pollute conversations", async (t) => {
  const directory = createTemporaryDirectory();
  let upstreamError = new TypeError("fetch failed");
  const api = await startTestApi(
    path.join(directory, "workspace.sqlite"),
    async (message) => {
      if (upstreamError) throw upstreamError;
      return `Recovered reply to: ${message}`;
    },
  );

  t.after(async () => {
    await closeServer(api.server);
    api.db.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const user = api.createClient();
  const registration = await user.request("/auth/register", {
    method: "POST",
    body: {
      email: "qassist-failure@example.com",
      displayName: "Failure Tester",
      password: "StrongFailurePassword123!",
    },
  });
  assert.equal(registration.response.status, 201);

  const timeoutError = new Error("request timed out");
  timeoutError.name = "RequestTimeoutError";
  const rateLimitError = Object.assign(new Error("quota details"), { status: 429 });
  const unavailableModelError = Object.assign(new Error("private upstream details"), { status: 404 });
  const failures = [
    { error: new TypeError("fetch failed"), status: 503, message: /Unable to reach Gemini/i },
    { error: timeoutError, status: 504, message: /timed out/i },
    { error: rateLimitError, status: 429, message: /rate-limited/i },
    { error: unavailableModelError, status: 503, message: /GEMINI_MODEL/i },
  ];

  for (const scenario of failures) {
    upstreamError = scenario.error;
    const response = await user.request("/chat", {
      method: "POST",
      body: { message: "Failed request should not be saved" },
    });

    assert.equal(response.response.status, scenario.status);
    assert.match(response.data.error, scenario.message);
    assert.doesNotMatch(response.data.error, /private upstream details|fetch failed|quota details/);
    assert.deepEqual((await user.request("/messages")).data, []);
    assert.equal(
      api.db.prepare(`
        SELECT COUNT(*) AS count
        FROM qassist_conversations
        WHERE user_id = ?
      `).get(registration.data.user.id).count,
      0,
    );
  }

  upstreamError = null;
  const recovered = await user.request("/chat", {
    method: "POST",
    body: { message: "Retry the same question" },
  });
  assert.equal(recovered.response.status, 200);
  assert.deepEqual(
    (await user.request("/messages")).data.map((message) => message.type),
    ["user", "assistant"],
  );
});

test("workspace data persists after reopening the database", async () => {
  const directory = createTemporaryDirectory();
  const databasePath = path.join(directory, "workspace.sqlite");

  let api;
  let reopenedDb;

  try {
    console.log("\nTEST 4: Database persistence");

    api = await startTestApi(databasePath, async () => "Mock response");

    const user = api.createClient();

    const registration = await user.request("/auth/register", {
      method: "POST",
      body: {
        email: "persist@example.com",
        displayName: "Persistence Test",
        password: "StrongPersistence123!",
      },
    });

    assert.equal(registration.response.status, 201);

    const project = await user.request("/projects", {
      method: "POST",
      body: {
        name: "Persistent Project",
        category: "Testing",
        priority: "High",
      },
    });

    assert.equal(project.response.status, 201);

    const userId = registration.data.user.id;

    const projectCountBefore = api.db.prepare(`
      SELECT COUNT(*) AS count
      FROM projects
      WHERE user_id = ?
    `).get(userId).count;

    assert.equal(projectCountBefore, 1);

    await closeServer(api.server);
    api.db.close();

    api = null;

    console.log("Reopening temporary database...");

    reopenedDb = createDatabase(databasePath);

    const persistedProject = reopenedDb.prepare(`
      SELECT name
      FROM projects
      WHERE user_id = ?
    `).get(userId);

    assert.equal(persistedProject.name, "Persistent Project");

    console.log("SUCCESS: User workspace survived database reopening.");
  } finally {
    if (api) {
      await closeServer(api.server);
      api.db.close();
    }

    if (reopenedDb && reopenedDb.isOpen) {
      reopenedDb.close();
    }

    fs.rmSync(directory, { recursive: true, force: true });
  }
});
