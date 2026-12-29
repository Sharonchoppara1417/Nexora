
const dns = require("node:dns");
const path = require("node:path");
const express = require("express");
const cors = require("cors");
const { GoogleGenAI } = require("@google/genai");
const { createDatabase } = require("./database");
const {
  hashPassword,
  verifyPassword,
  createSessionToken,
  hashSessionToken,
} = require("./auth");

require("dotenv").config({ path: path.join(__dirname, ".env") });
dns.setDefaultResultOrder("ipv4first");

const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requiredText(value, label, { min = 1, max = 5000 } = {}) {
  if (typeof value !== "string") {
    throw new HttpError(400, `${label} must be a string.`);
  }

  const text = value.trim();

  if (text.length < min || text.length > max) {
    throw new HttpError(
      400,
      `${label} must be between ${min} and ${max} characters.`
    );
  }

  return text;
}

function optionalText(value, label, max = 5000) {
  if (value === undefined || value === null) return "";

  if (typeof value !== "string" || value.trim().length > max) {
    throw new HttpError(
      400,
      `${label} must be a string of at most ${max} characters.`
    );
  }

  return value.trim();
}

function recordId(value) {
  const id = Number(value);

  if (!Number.isSafeInteger(id) || id < 1) {
    throw new HttpError(400, "A valid record ID is required.");
  }

  return id;
}

/*function optionalImportId(value) {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }

  return recordId(value);
}*/

function booleanValue(value, label) {
  if (typeof value !== "boolean") {
    throw new HttpError(400, `${label} must be a boolean.`);
  }

  return value ? 1 : 0;
}

function validateRegistration(payload) {
  const email = requiredText(payload.email, "Email", {
    min: 3,
    max: 254,
  }).toLowerCase();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpError(400, "Please provide a valid email address.");
  }

  const displayName = requiredText(payload.displayName, "Display name", {
    min: 1,
    max: 80,
  });

  if (
    typeof payload.password !== "string" ||
    payload.password.length < 8 ||
    payload.password.length > 128
  ) {
    throw new HttpError(
      400,
      "Password must contain between 8 and 128 characters."
    );
  }

  return { email, displayName, password: payload.password };
}

function validateProject(input) {
  return {
    name: requiredText(input.name, "Project name", {
      min: 2,
      max: 120,
    }),
    category: requiredText(input.category || "Work", "Project category", {
      max: 80,
    }),
    priority: requiredText(input.priority || "Medium", "Project priority", {
      max: 20,
    }),
  };
}

function validateArea(input) {
  return {
    name: requiredText(input.name, "Area name", {
      min: 2,
      max: 120,
    }),
    description: optionalText(input.description, "Area description", 1000),
    category: requiredText(input.category || "Personal", "Area category", {
      max: 80,
    }),
  };
}

function validateNote(input) {
  return {
    title: requiredText(input.title, "Note title", {
      min: 1,
      max: 240,
    }),
    category: requiredText(input.category || "Personal", "Note category", {
      max: 80,
    }),
    date: requiredText(input.date || "Today", "Note date", {
      max: 80,
    }),
    color: requiredText(input.color || "blue", "Note color", {
      max: 40,
    }),
    content: optionalText(input.content, "Note content", 20000),
  };
}

function validateResource(input) {
  const title = requiredText(input.title, "Resource title", {
    min: 2,
    max: 240,
  });

  const url = requiredText(input.url, "Resource URL", {
    max: 2048,
  });

  let parsedUrl;

  try {
    parsedUrl = new URL(url);
  } catch {
    throw new HttpError(400, "Enter a valid http or https resource URL.");
  }

  if (!["http:", "https:"].includes(parsedUrl.protocol)) {
    throw new HttpError(400, "Enter a valid http or https resource URL.");
  }

  return {
    title,
    url: parsedUrl.toString(),
    category: requiredText(input.category || "Other", "Resource category", {
      max: 80,
    }),
  };
}

function transaction(db, action) {
  db.exec("BEGIN IMMEDIATE");

  try {
    const result = action();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function markWorkspaceInitialized(db, userId) {
  db.prepare(`
    INSERT INTO user_workspace_meta (user_id, key, value)
    VALUES (?, 'initial_import_complete', 'true')
    ON CONFLICT(user_id, key)
    DO UPDATE SET value = excluded.value
  `).run(userId);
}

function getProject(db, id, userId) {
  return db.prepare(`
    SELECT id, name, category, priority, status
    FROM projects
    WHERE id = ? AND user_id = ?
  `).get(id, userId);
}

function getProjectId(db, input, userId) {
  const projectId = recordId(input.projectId);
  const project = getProject(db, projectId, userId);

  if (!project) {
    throw new HttpError(400, "Invalid project.");
  }

  return projectId;
}

function getTask(db, id, userId) {
  const task = db.prepare(`
    SELECT
      tasks.id,
      tasks.title,
      projects.name AS project,
      projects.id AS projectId,
      tasks.completed
    FROM tasks
    JOIN projects
      ON projects.id = tasks.project_id
     AND projects.user_id = tasks.user_id
    WHERE tasks.id = ?
      AND tasks.user_id = ?
      AND projects.user_id = ?
  `).get(id, userId, userId);

  return task
    ? { ...task, completed: Boolean(task.completed) }
    : undefined;
}

function validateTask(input, db, userId) {
  return {
    title: requiredText(input.title, "Task title", {
      min: 2,
      max: 240,
    }),
    projectId: getProjectId(db, input, userId),
    completed:
      input.completed === undefined
        ? 0
        : booleanValue(input.completed, "Task completion"),
  };
}

function saveSettings(db, input, userId) {
  const current = db.prepare(`
    SELECT profile, theme
    FROM user_settings
    WHERE user_id = ?
  `).get(userId) || { profile: "User", theme: "dark" };

  const profile =
    input.profile === undefined
      ? current.profile
      : requiredText(input.profile, "Profile name", {
          min: 1,
          max: 120,
        });

  const theme =
    input.theme === undefined
      ? current.theme
      : requiredText(input.theme, "Theme", { max: 10 });

  if (!["dark", "light"].includes(theme)) {
    throw new HttpError(400, "Theme must be either dark or light.");
  }

  db.prepare(`
    INSERT INTO user_settings (user_id, profile, theme)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id)
    DO UPDATE SET
      profile = excluded.profile,
      theme = excluded.theme,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  `).run(userId, profile, theme);

  markWorkspaceInitialized(db, userId);

  return { profile, theme };
}

function getWorkspace(db, userId) {
  const projects = db.prepare(`
    SELECT id, name, category, priority, status
    FROM projects
    WHERE user_id = ?
    ORDER BY id
  `).all(userId);

  const tasks = db.prepare(`
    SELECT
      tasks.id,
      tasks.title,
      projects.name AS project,
      projects.id AS projectId,
      tasks.completed
    FROM tasks
    JOIN projects
      ON projects.id = tasks.project_id
     AND projects.user_id = tasks.user_id
    WHERE tasks.user_id = ?
      AND projects.user_id = ?
    ORDER BY tasks.id
  `).all(userId, userId).map((task) => ({
    ...task,
    completed: Boolean(task.completed),
  }));

  const notes = db.prepare(`
    SELECT id, title, category, date, color, content
    FROM notes
    WHERE user_id = ?
    ORDER BY id DESC
  `).all(userId);

  const areas = db.prepare(`
    SELECT id, name, description, category
    FROM areas
    WHERE user_id = ?
    ORDER BY id
  `).all(userId);

  const resources = db.prepare(`
    SELECT id, title, url, category
    FROM resources
    WHERE user_id = ?
    ORDER BY id
  `).all(userId);

  const savedSettings = db.prepare(`
    SELECT profile, theme
    FROM user_settings
    WHERE user_id = ?
  `).get(userId);

  const messages = db.prepare(`
    SELECT
      qassist_messages.id,
      qassist_messages.role AS type,
      qassist_messages.text,
      qassist_messages.created_at AS createdAt
    FROM qassist_messages
    JOIN qassist_conversations
      ON qassist_conversations.id = qassist_messages.conversation_id
    WHERE qassist_conversations.user_id = ?
    ORDER BY qassist_messages.id
  `).all(userId);

  const initialized = db.prepare(`
    SELECT value
    FROM user_workspace_meta
    WHERE user_id = ?
      AND key = 'initial_import_complete'
  `).get(userId);

  const recordCount = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM projects WHERE user_id = ?) +
      (SELECT COUNT(*) FROM tasks WHERE user_id = ?) +
      (SELECT COUNT(*) FROM notes WHERE user_id = ?) +
      (SELECT COUNT(*) FROM areas WHERE user_id = ?) +
      (SELECT COUNT(*) FROM resources WHERE user_id = ?) +
      (
        SELECT COUNT(*)
        FROM qassist_messages m
        JOIN qassist_conversations c
          ON c.id = m.conversation_id
        WHERE c.user_id = ?
      ) AS total
  `).get(
    userId,
    userId,
    userId,
    userId,
    userId,
    userId
  ).total;

  return {
    projects,
    tasks,
    notes,
    areas,
    resources,
    settings: savedSettings || { profile: "User", theme: "dark" },
    messages,
    needsImport: !initialized && recordCount === 0,
  };
}

function claimLegacyWorkspace(db, userId) {
  const existingClaim = db.prepare(`
    SELECT id
    FROM legacy_workspace_claim
    WHERE id = 1
  `).get();

  if (existingClaim) {
    return false;
  }

  // Assign only records that have not already been assigned.
  for (const table of [
    "projects",
    "tasks",
    "notes",
    "areas",
    "resources",
    "qassist_conversations",
  ]) {
    db.prepare(`
      UPDATE ${table}
      SET user_id = ?
      WHERE user_id IS NULL
    `).run(userId);
  }

  // The migrated settings row is also initially unassigned.
  db.prepare(`
    UPDATE user_settings
    SET user_id = ?,
        profile = CASE
          WHEN trim(profile) = '' THEN 'User'
          ELSE profile
        END
    WHERE user_id IS NULL
  `).run(userId);

  db.prepare(`
    INSERT INTO legacy_workspace_claim (id, claimed_by_user_id)
    VALUES (1, ?)
  `).run(userId);

 

  return true;
}

function getCookieValue(req, cookieName) {
  const cookieHeader = req.headers.cookie || "";

  const cookie = cookieHeader
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${cookieName}=`));

  return cookie ? cookie.slice(cookieName.length + 1) : "";
}

function sessionCookie(token, maxAgeSeconds) {
  const parts = [
    `rf_session=${token}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${maxAgeSeconds}`,
  ];

  if (process.env.NODE_ENV === "production") {
    parts.push("Secure");
  }

  return parts.join("; ");
}

function clearSessionCookie() {
  const parts = [
    "rf_session=",
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    "Max-Age=0",
  ];

  if (process.env.NODE_ENV === "production") {
    parts.push("Secure");
  }

  return parts.join("; ");
}

function createSession(db, userId) {
  const token = createSessionToken();
  const tokenHash = hashSessionToken(token);

  const expiresAt = new Date(
    Date.now() + SESSION_DURATION_MS
  ).toISOString();

  db.prepare(`
    INSERT INTO sessions (user_id, token_hash, expires_at)
    VALUES (?, ?, ?)
  `).run(userId, tokenHash, expiresAt);

  return token;
}

function requireAuthentication(db) {
  return (req, res, next) => {
    try {
      const token = getCookieValue(req, "rf_session");

      if (!token) {
        return res.status(401).json({
          error: "Please log in to continue.",
        });
      }

      let tokenHash;

      try {
        tokenHash = hashSessionToken(token);
      } catch {
        return res.status(401).json({
          error: "Invalid session. Please log in again.",
        });
      }

      const session = db.prepare(`
        SELECT
          sessions.user_id,
          users.email,
          users.display_name
        FROM sessions
        JOIN users
          ON users.id = sessions.user_id
        WHERE sessions.token_hash = ?
          AND sessions.expires_at > ?
      `).get(tokenHash, new Date().toISOString());

      if (!session) {
        return res.status(401).json({
          error: "Your session has expired. Please log in again.",
        });
      }

      req.user = {
        id: session.user_id,
        email: session.email,
        displayName: session.display_name,
      };

      next();
    } catch (error) {
      next(error);
    }
  };
}

function validateImportedArray(value, label) {
  if (!Array.isArray(value)) {
    throw new HttpError(400, `${label} must be an array.`);
  }

  return value;
}

function importWorkspace(
  db,
  input,
  userId,
  { insideTransaction = false, force = false } = {}
) {
  const projects = validateImportedArray(input.projects, "Projects");
  const tasks = validateImportedArray(input.tasks, "Tasks");
  const notes = validateImportedArray(input.notes, "Notes");
  const areas = validateImportedArray(input.areas, "Areas");
  const resources = validateImportedArray(input.resources, "Resources");
  const messages = validateImportedArray(input.messages, "Messages");

  const importIfAllowed = () => {
    const workspace = getWorkspace(db, userId);

    const hasRecords =
      workspace.projects.length +
      workspace.tasks.length +
      workspace.notes.length +
      workspace.areas.length +
      workspace.resources.length +
      workspace.messages.length > 0;

    if (!force && (!workspace.needsImport || hasRecords)) {
      return {
        imported: false,
        reason: "database_not_empty",
      };
    }

    const projectIds = new Map();

    const insertProject = db.prepare(`
      INSERT INTO projects
        (name, category, priority, status, user_id)
      VALUES (?, ?, ?, ?, ?)
    `);

    for (const source of projects) {
      const project = validateProject(source);
      const status =
        optionalText(source.status, "Project status", 40) ||
        "Not Started";

      const result = insertProject.run(
        project.name,
        project.category,
        project.priority,
        status,
        userId
      );

      if (source.id !== undefined) {
        projectIds.set(
          String(source.id),
          Number(result.lastInsertRowid)
        );
      }
    }

    const insertTask = db.prepare(`
      INSERT INTO tasks
        (title, project_id, completed, user_id)
      VALUES (?, ?, ?, ?)
    `);

    for (const source of tasks) {
      const originalProjectId = source.projectId;

      const mappedProjectId =
        projectIds.get(String(originalProjectId)) ??
        originalProjectId;

      const task = validateTask({
        ...source,
        projectId: mappedProjectId,
      }, db, userId);

      insertTask.run(
        task.title,
        task.projectId,
        task.completed,
        userId
      );
    }

    const insertNote = db.prepare(`
      INSERT INTO notes
        (title, category, date, color, content, user_id)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    for (const source of notes) {
      const note = validateNote(source);

      insertNote.run(
        note.title,
        note.category,
        note.date,
        note.color,
        note.content,
        userId
      );
    }

    const insertArea = db.prepare(`
      INSERT INTO areas
        (name, description, category, user_id)
      VALUES (?, ?, ?, ?)
    `);

    for (const source of areas) {
      const area = validateArea(source);

      insertArea.run(
        area.name,
        area.description,
        area.category,
        userId
      );
    }

    const insertResource = db.prepare(`
      INSERT INTO resources
        (title, url, category, user_id)
      VALUES (?, ?, ?, ?)
    `);

    for (const source of resources) {
      const resource = validateResource(source);

      insertResource.run(
        resource.title,
        resource.url,
        resource.category,
        userId
      );
    }

    const settings = input.settings || {};

    saveSettings(db, {
      profile: settings.profile || "User",
      theme: settings.theme || "dark",
    }, userId);

    if (messages.length > 0) {
      const conversationResult = db.prepare(`
        INSERT INTO qassist_conversations (title, user_id)
        VALUES ('QAssist', ?)
      `).run(userId);

      const conversationId = Number(conversationResult.lastInsertRowid);

      const insertMessage = db.prepare(`
        INSERT INTO qassist_messages
          (conversation_id, role, text)
        VALUES (?, ?, ?)
      `);

      for (const message of messages) {
        if (!message || !["user", "assistant"].includes(message.type)) {
          throw new HttpError(
            400,
            "A QAssist message has an invalid type."
          );
        }

        insertMessage.run(
          conversationId,
          message.type,
          requiredText(message.text, "QAssist message", {
            max: 20000,
          })
        );
      }
    }

    markWorkspaceInitialized(db, userId);

    return { imported: true };
  };

  return insideTransaction
    ? importIfAllowed()
    : transaction(db, importIfAllowed);
}

function ensureConversation(db, userId) {
  let conversation = db.prepare(`
    SELECT id
    FROM qassist_conversations
    WHERE user_id = ?
    ORDER BY id
    LIMIT 1
  `).get(userId);

  if (!conversation) {
    const result = db.prepare(`
      INSERT INTO qassist_conversations (title, user_id)
      VALUES ('QAssist', ?)
    `).run(userId);

    conversation = { id: Number(result.lastInsertRowid) };
  }

  return conversation.id;
}

function insertChatMessage(db, userId, role, text) {
  const conversationId = ensureConversation(db, userId);

  db.prepare(`
    INSERT INTO qassist_messages (conversation_id, role, text)
    VALUES (?, ?, ?)
  `).run(conversationId, role, text);

  db.prepare(`
    UPDATE qassist_conversations
    SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE id = ? AND user_id = ?
  `).run(conversationId, userId);

  markWorkspaceInitialized(db, userId);
}

function createGeminiResponder() {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    return async () => {
      throw new HttpError(
        503,
        "QAssist is not configured. Set GEMINI_API_KEY in server/.env."
      );
    };
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { timeout: 25000 },
  });

  return async (message) => {
    const maxAttempts = 3;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const response = await ai.models.generateContent({
          model: "gemini-3.5-flash-lite",
          contents: `
You are QAssist, a friendly learning assistant inside ResearchFlow.

The user asked:
${message}

Explain the answer in simple, beginner-friendly English.

Follow these formatting rules:

1. Start with a clear title.
2. Explain what the topic means.
3. Explain why it is used.
4. Use numbered steps when appropriate.
5. Use bullet points for important information.
6. Give a simple real-life example.
7. Give a software development example for technical topics when useful.
8. Explain difficult technical words simply.
9. Keep paragraphs short.
10. End with a short Key Takeaway.

Important:
- Use Markdown headings and lists.
- Avoid long continuous paragraphs.
- Do not repeat information.
- Do not force unnecessary sections for simple questions.
- Keep answers easy to understand.
`,
        });

        return response.text;
      } catch (error) {
        const status = error.status || error.code;

        const networkErrors = [
          "ENOTFOUND",
          "EAI_AGAIN",
          "ECONNRESET",
          "ETIMEDOUT",
          "UND_ERR_CONNECT_TIMEOUT",
        ];

        const retryable =
          [429, 500, 502, 503, 504].includes(status) ||
          ["RequestTimeoutError", "TimeoutError"].includes(error.name) ||
          networkErrors.includes(status) ||
          networkErrors.includes(error.cause?.code);

        if (!retryable || attempt === maxAttempts) {
          throw error;
        }

        await new Promise((resolve) =>
          setTimeout(resolve, attempt * 2000)
        );
      }
    }

    throw new Error("QAssist could not complete the request.");
  };
}

function createApp({
  db,
  generateAIResponse = createGeminiResponder(),
} = {}) {
  if (!db) {
    throw new Error("A SQLite database connection is required.");
  }

  const app = express();

  const allowedOrigins = (
    process.env.CORS_ORIGINS ||
    [
      "http://localhost:5173",
      "http://127.0.0.1:5173",
      "http://localhost:4173",
      "http://127.0.0.1:4173",
    ].join(",")
  )
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.use(cors({
    origin(origin, callback) {
      callback(null, !origin || allowedOrigins.includes(origin));
    },
    credentials: true,
  }));

  app.use(express.json({ limit: "1mb" }));

  // Public routes

  app.get("/", (req, res) => {
    res.send("ResearchFlow AI Backend is running!");
  });

  app.get("/api/health", (req, res) => {
    db.prepare("SELECT 1").get();
    res.json({ status: "ok", database: "connected" });
  });

  app.post("/api/auth/register", async (req, res, next) => {
    try {
      const registration = validateRegistration(req.body || {});

      const passwordHash = await hashPassword(registration.password);

      const result = transaction(db, () => {
        const userResult = db.prepare(`
          INSERT INTO users (email, display_name, password_hash)
          VALUES (?, ?, ?)
        `).run(
          registration.email,
          registration.displayName,
          passwordHash
        );

        const userId = Number(userResult.lastInsertRowid);

        // Only the first registered account can claim unassigned
        // legacy workspace records.
        claimLegacyWorkspace(db, userId);

        const token = createSession(db, userId);

        const user = db.prepare(`
          SELECT id, email, display_name
          FROM users
          WHERE id = ?
        `).get(userId);

        return { user, token };
      });

      res.setHeader(
        "Set-Cookie",
        sessionCookie(result.token, SESSION_DURATION_MS / 1000)
      );

      res.status(201).json({
        message: "Account created successfully.",
        user: result.user,
      });
          } catch (error) {
      if (
        error.code === "SQLITE_CONSTRAINT_UNIQUE" ||
        error.errcode === 2067
      ) {
        return res.status(409).json({
          error: "An account with this email already exists.",
        });
      }

      next(error);
    }
  });

  app.post("/api/auth/login", async (req, res, next) => {
    try {
      const email = requiredText(req.body?.email, "Email", {
        min: 3,
        max: 254,
      }).toLowerCase();

      if (
        typeof req.body?.password !== "string" ||
        req.body.password.length < 1 ||
        req.body.password.length > 128
      ) {
        throw new HttpError(400, "A valid password is required.");
      }

      const user = db.prepare(`
        SELECT id, email, display_name, password_hash
        FROM users
        WHERE email = ?
      `).get(email);

      if (
        !user ||
        !(await verifyPassword(req.body.password, user.password_hash))
      ) {
        throw new HttpError(401, "Invalid email or password.");
      }

      const token = createSession(db, user.id);

      res.setHeader(
        "Set-Cookie",
        sessionCookie(token, SESSION_DURATION_MS / 1000)
      );

      res.json({
        message: "Login successful.",
        user: {
          id: user.id,
          email: user.email,
          display_name: user.display_name,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/auth/logout", (req, res, next) => {
    try {
      const token = getCookieValue(req, "rf_session");

      if (token) {
        try {
          const tokenHash = hashSessionToken(token);

          db.prepare(`
            DELETE FROM sessions
            WHERE token_hash = ?
          `).run(tokenHash);
        } catch {
          // An invalid cookie should not prevent logout.
        }
      }

      res.setHeader("Set-Cookie", clearSessionCookie());

      res.json({ message: "Logged out successfully." });
    } catch (error) {
      next(error);
    }
  });

  // Every route below this point requires an authenticated user.
  app.use("/api", requireAuthentication(db));

  app.get("/api/auth/me", (req, res) => {
    res.json({ user: req.user });
  });

  // Workspace

  app.get("/api/workspace", (req, res) => {
    res.json(getWorkspace(db, req.user.id));
  });

  app.post("/api/workspace/import", (req, res) => {
    const result = importWorkspace(
      db,
      req.body || {},
      req.user.id
    );

    res.json({
      ...result,
      workspace: getWorkspace(db, req.user.id),
    });
  });

  app.post("/api/workspace/reset", (req, res) => {
    const userId = req.user.id;
    const payload = req.body || {};

    const resetData = {
      projects: payload.projects || [],
      tasks: payload.tasks || [],
      notes: payload.notes || [],
      areas: payload.areas || [],
      resources: payload.resources || [],
      messages: [],
      settings: { profile: "User", theme: "dark" },
    };

    for (const key of [
      "projects",
      "tasks",
      "notes",
      "areas",
      "resources",
    ]) {
      validateImportedArray(resetData[key], key);
    }

    transaction(db, () => {
      db.prepare(`
        DELETE FROM qassist_conversations
        WHERE user_id = ?
      `).run(userId);

      db.prepare("DELETE FROM tasks WHERE user_id = ?").run(userId);
      db.prepare("DELETE FROM projects WHERE user_id = ?").run(userId);
      db.prepare("DELETE FROM notes WHERE user_id = ?").run(userId);
      db.prepare("DELETE FROM areas WHERE user_id = ?").run(userId);
      db.prepare("DELETE FROM resources WHERE user_id = ?").run(userId);
      db.prepare("DELETE FROM user_settings WHERE user_id = ?").run(userId);

      db.prepare(`
        DELETE FROM user_workspace_meta
        WHERE user_id = ?
          AND key = 'initial_import_complete'
      `).run(userId);

      importWorkspace(db, resetData, userId, {
        insideTransaction: true,
        force: true,
      });
    });

    res.json(getWorkspace(db, userId));
  });

  // Projects

  app.get("/api/projects", (req, res) => {
    res.json(getWorkspace(db, req.user.id).projects);
  });

  app.post("/api/projects", (req, res) => {
    const project = validateProject(req.body || {});

    const result = db.prepare(`
      INSERT INTO projects
        (name, category, priority, status, user_id)
      VALUES (?, ?, ?, 'Not Started', ?)
    `).run(
      project.name,
      project.category,
      project.priority,
      req.user.id
    );

    markWorkspaceInitialized(db, req.user.id);

    res.status(201).json(
      getProject(db, Number(result.lastInsertRowid), req.user.id)
    );
  });

  app.put("/api/projects/:id", (req, res) => {
    const id = recordId(req.params.id);

    if (!getProject(db, id, req.user.id)) {
      throw new HttpError(404, "Project not found.");
    }

    const project = validateProject(req.body || {});

    db.prepare(`
      UPDATE projects
      SET name = ?,
          category = ?,
          priority = ?,
          updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ?
        AND user_id = ?
    `).run(
      project.name,
      project.category,
      project.priority,
      id,
      req.user.id
    );

    markWorkspaceInitialized(db, req.user.id);

    res.json(getProject(db, id, req.user.id));
  });

  app.delete("/api/projects/:id", (req, res) => {
    const result = db.prepare(`
      DELETE FROM projects
      WHERE id = ?
        AND user_id = ?
    `).run(recordId(req.params.id), req.user.id);

    if (result.changes === 0) {
      throw new HttpError(404, "Project not found.");
    }

    markWorkspaceInitialized(db, req.user.id);
    res.status(204).end();
  });

  // Tasks

  app.get("/api/tasks", (req, res) => {
    res.json(getWorkspace(db, req.user.id).tasks);
  });

  app.post("/api/tasks", (req, res) => {
    const task = validateTask(req.body || {}, db, req.user.id);

    const result = db.prepare(`
      INSERT INTO tasks (title, project_id, completed, user_id)
      VALUES (?, ?, ?, ?)
    `).run(
      task.title,
      task.projectId,
      task.completed,
      req.user.id
    );

    markWorkspaceInitialized(db, req.user.id);

    res.status(201).json(
      getTask(db, Number(result.lastInsertRowid), req.user.id)
    );
  });

  app.put("/api/tasks/:id", (req, res) => {
    const id = recordId(req.params.id);
    const current = getTask(db, id, req.user.id);

    if (!current) {
      throw new HttpError(404, "Task not found.");
    }

    const task = validateTask({
      title: req.body?.title ?? current.title,
      projectId: req.body?.projectId ?? current.projectId,
      completed: req.body?.completed ?? current.completed,
    }, db, req.user.id);

    db.prepare(`
      UPDATE tasks
      SET title = ?,
          project_id = ?,
          completed = ?,
          updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ?
        AND user_id = ?
    `).run(
      task.title,
      task.projectId,
      task.completed,
      id,
      req.user.id
    );

    markWorkspaceInitialized(db, req.user.id);

    res.json(getTask(db, id, req.user.id));
  });

  app.delete("/api/tasks/:id", (req, res) => {
    const result = db.prepare(`
      DELETE FROM tasks
      WHERE id = ?
        AND user_id = ?
    `).run(recordId(req.params.id), req.user.id);

    if (result.changes === 0) {
      throw new HttpError(404, "Task not found.");
    }

    markWorkspaceInitialized(db, req.user.id);
    res.status(204).end();
  });

  // Notes

  app.get("/api/notes", (req, res) => {
    res.json(getWorkspace(db, req.user.id).notes);
  });

  app.post("/api/notes", (req, res) => {
    const note = validateNote(req.body || {});

    const result = db.prepare(`
      INSERT INTO notes
        (title, category, date, color, content, user_id)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      note.title,
      note.category,
      note.date,
      note.color,
      note.content,
      req.user.id
    );

    markWorkspaceInitialized(db, req.user.id);

    res.status(201).json(
      db.prepare(`
        SELECT id, title, category, date, color, content
        FROM notes
        WHERE id = ? AND user_id = ?
      `).get(Number(result.lastInsertRowid), req.user.id)
    );
  });

  app.put("/api/notes/:id", (req, res) => {
    const id = recordId(req.params.id);

    const current = db.prepare(`
      SELECT *
      FROM notes
      WHERE id = ? AND user_id = ?
    `).get(id, req.user.id);

    if (!current) {
      throw new HttpError(404, "Note not found.");
    }

    const note = validateNote({
      title: req.body?.title ?? current.title,
      category: req.body?.category ?? current.category,
      date: req.body?.date ?? current.date,
      color: req.body?.color ?? current.color,
      content: req.body?.content ?? current.content,
    });

    db.prepare(`
      UPDATE notes
      SET title = ?,
          category = ?,
          date = ?,
          color = ?,
          content = ?,
          updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ? AND user_id = ?
    `).run(
      note.title,
      note.category,
      note.date,
      note.color,
      note.content,
      id,
      req.user.id
    );

    markWorkspaceInitialized(db, req.user.id);

    res.json({
      id,
      ...note,
    });
  });

  app.delete("/api/notes/:id", (req, res) => {
    const result = db.prepare(`
      DELETE FROM notes
      WHERE id = ? AND user_id = ?
    `).run(recordId(req.params.id), req.user.id);

    if (result.changes === 0) {
      throw new HttpError(404, "Note not found.");
    }

    markWorkspaceInitialized(db, req.user.id);
    res.status(204).end();
  });

  // Areas

  app.get("/api/areas", (req, res) => {
    res.json(getWorkspace(db, req.user.id).areas);
  });

  app.post("/api/areas", (req, res) => {
    const area = validateArea(req.body || {});

    const result = db.prepare(`
      INSERT INTO areas (name, description, category, user_id)
      VALUES (?, ?, ?, ?)
    `).run(
      area.name,
      area.description,
      area.category,
      req.user.id
    );

    markWorkspaceInitialized(db, req.user.id);

    res.status(201).json(
      db.prepare(`
        SELECT id, name, description, category
        FROM areas
        WHERE id = ? AND user_id = ?
      `).get(Number(result.lastInsertRowid), req.user.id)
    );
  });

  app.put("/api/areas/:id", (req, res) => {
    const id = recordId(req.params.id);

    const current = db.prepare(`
      SELECT *
      FROM areas
      WHERE id = ? AND user_id = ?
    `).get(id, req.user.id);

    if (!current) {
      throw new HttpError(404, "Area not found.");
    }

    const area = validateArea({
      name: req.body?.name ?? current.name,
      description: req.body?.description ?? current.description,
      category: req.body?.category ?? current.category,
    });

    db.prepare(`
      UPDATE areas
      SET name = ?,
          description = ?,
          category = ?,
          updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ? AND user_id = ?
    `).run(
      area.name,
      area.description,
      area.category,
      id,
      req.user.id
    );

    markWorkspaceInitialized(db, req.user.id);

    res.json({ id, ...area });
  });

  app.delete("/api/areas/:id", (req, res) => {
    const result = db.prepare(`
      DELETE FROM areas
      WHERE id = ? AND user_id = ?
    `).run(recordId(req.params.id), req.user.id);

    if (result.changes === 0) {
      throw new HttpError(404, "Area not found.");
    }

    markWorkspaceInitialized(db, req.user.id);
    res.status(204).end();
  });

  // Resources

  app.get("/api/resources", (req, res) => {
    res.json(getWorkspace(db, req.user.id).resources);
  });

  app.post("/api/resources", (req, res) => {
    const resource = validateResource(req.body || {});

    const result = db.prepare(`
      INSERT INTO resources (title, url, category, user_id)
      VALUES (?, ?, ?, ?)
    `).run(
      resource.title,
      resource.url,
      resource.category,
      req.user.id
    );

    markWorkspaceInitialized(db, req.user.id);

    res.status(201).json(
      db.prepare(`
        SELECT id, title, url, category
        FROM resources
        WHERE id = ? AND user_id = ?
      `).get(Number(result.lastInsertRowid), req.user.id)
    );
  });

  app.put("/api/resources/:id", (req, res) => {
    const id = recordId(req.params.id);

    const current = db.prepare(`
      SELECT *
      FROM resources
      WHERE id = ? AND user_id = ?
    `).get(id, req.user.id);

    if (!current) {
      throw new HttpError(404, "Resource not found.");
    }

    const resource = validateResource({
      title: req.body?.title ?? current.title,
      url: req.body?.url ?? current.url,
      category: req.body?.category ?? current.category,
    });

    db.prepare(`
      UPDATE resources
      SET title = ?,
          url = ?,
          category = ?,
          updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ? AND user_id = ?
    `).run(
      resource.title,
      resource.url,
      resource.category,
      id,
      req.user.id
    );

    markWorkspaceInitialized(db, req.user.id);

    res.json({ id, ...resource });
  });

  app.delete("/api/resources/:id", (req, res) => {
    const result = db.prepare(`
      DELETE FROM resources
      WHERE id = ? AND user_id = ?
    `).run(recordId(req.params.id), req.user.id);

    if (result.changes === 0) {
      throw new HttpError(404, "Resource not found.");
    }

    markWorkspaceInitialized(db, req.user.id);
    res.status(204).end();
  });

  // Settings

  app.get("/api/settings", (req, res) => {
    const settings = db.prepare(`
      SELECT profile, theme
      FROM user_settings
      WHERE user_id = ?
    `).get(req.user.id);

    res.json(settings || { profile: "User", theme: "dark" });
  });

  app.put("/api/settings", (req, res) => {
    res.json(saveSettings(db, req.body || {}, req.user.id));
  });

  // QAssist messages and chat

  app.get("/api/messages", (req, res) => {
    res.json(getWorkspace(db, req.user.id).messages);
  });

  app.delete("/api/messages", (req, res) => {
    db.prepare(`
      DELETE FROM qassist_conversations
      WHERE user_id = ?
    `).run(req.user.id);

    markWorkspaceInitialized(db, req.user.id);
    res.status(204).end();
  });

  app.post("/api/chat", async (req, res, next) => {
    const userId = req.user.id;

    try {
      const message = requiredText(req.body?.message, "Message", {
        max: 20000,
      });

      const reply = await generateAIResponse(message);

      if (typeof reply !== "string" || !reply.trim()) {
        throw new Error("QAssist returned an empty response.");
      }

      transaction(db, () => {
        insertChatMessage(db, userId, "user", message);
        insertChatMessage(db, userId, "assistant", reply.trim());
      });

      res.json({ reply: reply.trim() });
    } catch (error) {
      if (error instanceof HttpError && error.status === 400) {
        return next(error);
      }

      const status = Number(error?.status || error?.code);
      const isTimeout =
        ["RequestTimeoutError", "TimeoutError"].includes(error?.name) ||
        ["ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT"].includes(error?.code) ||
        ["ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT"].includes(error?.cause?.code);
      const isNetworkError =
        error instanceof TypeError ||
        ["ENOTFOUND", "EAI_AGAIN", "ECONNRESET"].includes(error?.code) ||
        ["ENOTFOUND", "EAI_AGAIN", "ECONNRESET"].includes(error?.cause?.code);
      let responseStatus = 503;
      let publicMessage = "QAssist is temporarily unavailable. Please try again shortly.";

      if (error instanceof HttpError) {
        publicMessage = error.message;
      } else if (isTimeout) {
        responseStatus = 504;
        publicMessage = "QAssist timed out waiting for Gemini. Please try again.";
      } else if (status === 429) {
        responseStatus = 429;
        publicMessage = "QAssist is currently rate-limited. Please wait a moment and try again.";
      } else if (status === 404) {
        publicMessage = "The configured Gemini model is unavailable. Check GEMINI_MODEL.";
      } else if (status === 401 || status === 403) {
        publicMessage = "QAssist could not authenticate with Gemini. Check GEMINI_API_KEY.";
      } else if (isNetworkError) {
        publicMessage = "Unable to reach Gemini right now. Please try again shortly.";
      } else if (status >= 500) {
        publicMessage = `Gemini is temporarily unavailable (${status}). Please try again shortly.`;
      }

      if (!(error instanceof HttpError)) {
        console.error("Gemini request failed:", {
          status: Number.isFinite(status) ? status : undefined,
          name: error?.name,
          code: error?.code,
        });
      }

      return res.status(responseStatus).json({ error: publicMessage });
    }
  });

  // Unknown API route

  app.use("/api", (req, res) => {
    res.status(404).json({
      error: "API endpoint not found.",
    });
  });

  // Error handling

  app.use((error, req, res, next) => {
    if (res.headersSent) {
      return next(error);
    }

    if (
      error instanceof SyntaxError &&
      error.status === 400 &&
      "body" in error
    ) {
      return res.status(400).json({
        error: "Request body must be valid JSON.",
      });
    }

    const status = Number.isInteger(error.status)
      ? error.status
      : 500;

    if (status >= 500) {
      console.error("Request failed:", error.message);
    }

    return res.status(status).json({
      error:
        status >= 500
          ? "An unexpected server error occurred."
          : error.message,
    });
  });

  return app;
}

function startServer() {
  const databasePath = process.env.DATABASE_PATH
    ? path.resolve(__dirname, process.env.DATABASE_PATH)
    : path.join(__dirname, "data", "researchflow.sqlite");

  const db = createDatabase(databasePath);
  const app = createApp({ db });

  const port = Number(process.env.PORT || 5000);
  const host = process.env.HOST || "127.0.0.1";

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer from 1 to 65535.");
  }

  const server = app.listen(port, host, () => {
    console.log(`ResearchFlow API listening on http://${host}:${port}`);
    console.log(`SQLite database: ${databasePath}`);
  });

  function close() {
    server.close(() => db.close());
  }

  process.once("SIGINT", close);
  process.once("SIGTERM", close);

  return { app, server, db };
}

if (require.main === module) {
  startServer();
}

module.exports = {
  createApp,
  createGeminiResponder,
  getWorkspace,
  importWorkspace,
  startServer,
};
