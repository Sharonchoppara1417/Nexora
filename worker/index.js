
import {
  hashPassword,
  verifyPassword,
  createSessionToken,
  hashSessionToken,
} from "./auth.js";
import {
  createGeminiResponder,
  deriveConversationTitle,
  selectWorkspaceContext,
} from "./qassist.js";

const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_JSON_BODY_BYTES = 1024 * 1024;
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

class HttpError extends Error {
  constructor(status, message, headers = {}) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
}

function applySecurityHeaders(response, { isApi = false } = {}) {
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("X-Frame-Options", "DENY");
  if (isApi) {
    headers.set("Cache-Control", "no-store");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function jsonResponse(data, status = 200, headers = {}) {
  return applySecurityHeaders(Response.json(data, { status, headers }), { isApi: true });
}

function noContent(headers = {}) {
  return applySecurityHeaders(new Response(null, { status: 204, headers }), { isApi: true });
}

function methodNotAllowed(allowedMethods) {
  return jsonResponse(
    { error: "Method not allowed." },
    405,
    { Allow: allowedMethods.join(", ") },
  );
}

function statement(db, sql, params = []) {
  const prepared = db.prepare(sql);
  return params.length ? prepared.bind(...params) : prepared;
}

// Accept both first(db, sql, id) and first(db, sql, [id, otherId]).
function normalizeParams(params) {
  return params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
}

async function first(db, sql, ...params) {
  return statement(db, sql, normalizeParams(params)).first();
}

async function all(db, sql, ...params) {
  const result = await statement(db, sql, normalizeParams(params)).all();
  return result.results || [];
}

function requiredText(value, label, { min = 1, max = 5000 } = {}) {
  if (typeof value !== "string") {
    throw new HttpError(400, `${label} must be a string.`);
  }
  const text = value.trim();
  if (text.length < min || text.length > max) {
    throw new HttpError(400, `${label} must be between ${min} and ${max} characters.`);
  }
  return text;
}

function optionalText(value, label, max = 5000) {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string" || value.trim().length > max) {
    throw new HttpError(400, `${label} must be a string of at most ${max} characters.`);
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

function optionalRecordId(value) {
  if (value === undefined || value === null || value === "") return undefined;
  return recordId(value);
}



function booleanValue(value, label) {
  if (typeof value !== "boolean") {
    throw new HttpError(400, `${label} must be a boolean.`);
  }
  return value ? 1 : 0;
}

function validateProject(input) {
  return {
    name: requiredText(input.name, "Project name", { min: 2, max: 120 }),
    category: requiredText(input.category || "Work", "Project category", { max: 80 }),
    priority: requiredText(input.priority || "Medium", "Project priority", { max: 20 }),
  };
}

function validateArea(input) {
  return {
    name: requiredText(input.name, "Area name", { min: 2, max: 120 }),
    description: optionalText(input.description, "Area description", 1000),
    category: requiredText(input.category || "Personal", "Area category", { max: 80 }),
  };
}

function validateNote(input) {
  return {
    title: requiredText(input.title, "Note title", { min: 1, max: 240 }),
    category: requiredText(input.category || "Personal", "Note category", { max: 80 }),
    date: requiredText(input.date || "Today", "Note date", { max: 80 }),
    color: requiredText(input.color || "blue", "Note color", { max: 40 }),
    content: optionalText(input.content, "Note content", 20000),
  };
}

function validateResource(input) {
  const title = requiredText(input.title, "Resource title", { min: 2, max: 240 });
  const url = requiredText(input.url, "Resource URL", { max: 2048 });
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
    category: requiredText(input.category || "Other", "Resource category", { max: 80 }),
  };
}

function getProjectId(input, projects) {
  const projectId = optionalRecordId(input.projectId);
  if (projectId !== undefined) {
    if (!projects.some((project) => Number(project.id) === projectId)) {
      throw new HttpError(400, "Choose an existing project for this task.");
    }
    return projectId;
  }

  const projectName = requiredText(input.project, "Task project", { max: 120 });
  const project = projects.find((item) => item.name === projectName);
  if (!project) {
    throw new HttpError(400, "Choose an existing project for this task.");
  }
  return Number(project.id);
}

function validateTask(input, projects) {
  return {
    title: requiredText(input.title, "Task title", { min: 2, max: 240 }),
    projectId: getProjectId(input, projects),
    completed: input.completed === undefined ? 0 : booleanValue(input.completed, "Task completion"),
  };
}

function metaStatement(db, userId, key, value = "true") {
  return statement(db, `
    INSERT INTO user_workspace_meta (user_id, key, value)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value
  `, [userId, key, value]);
}

async function listConversations(db, userId) {
  const rows = await all(db, `
    SELECT
      c.id,
      c.title,
      c.created_at AS createdAt,
      c.updated_at AS updatedAt,
      (SELECT COUNT(*) FROM qassist_messages m WHERE m.conversation_id = c.id) AS messageCount,
      (SELECT m.text FROM qassist_messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS lastMessage
    FROM qassist_conversations c
    WHERE c.user_id = ?
    ORDER BY c.updated_at DESC, c.id DESC
  `, userId);

  return rows.map((row) => ({
    id: Number(row.id),
    title: row.title,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    messageCount: Number(row.messageCount || 0),
    lastMessage: row.lastMessage || "",
  }));
}

async function conversationById(db, conversationId, userId) {
  const row = await first(db, `
    SELECT
      c.id,
      c.title,
      c.created_at AS createdAt,
      c.updated_at AS updatedAt,
      (SELECT COUNT(*) FROM qassist_messages m WHERE m.conversation_id = c.id) AS messageCount,
      (SELECT m.text FROM qassist_messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS lastMessage
    FROM qassist_conversations c
    WHERE c.id = ? AND c.user_id = ?
  `, conversationId, userId);

  if (!row) return null;
  return {
    id: Number(row.id),
    title: row.title,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    messageCount: Number(row.messageCount || 0),
    lastMessage: row.lastMessage || "",
  };
}

async function getConversationMessages(db, conversationId, userId) {
  return all(db, `
    SELECT
      qassist_messages.id,
      qassist_messages.role AS type,
      qassist_messages.text,
      qassist_messages.created_at AS createdAt
    FROM qassist_messages
    JOIN qassist_conversations
      ON qassist_conversations.id = qassist_messages.conversation_id
    WHERE qassist_conversations.id = ?
      AND qassist_conversations.user_id = ?
    ORDER BY qassist_messages.id ASC
  `, conversationId, userId);
}

async function getWorkspace(db, userId) {
  const [
    projects,
    tasks,
    notes,
    areas,
    resources,
    savedSettings,
    conversations,
    initialized,
    count,
  ] = await Promise.all([
    all(db,
      "SELECT id, name, category, priority, status FROM projects WHERE user_id = ? ORDER BY id",
      userId),
    all(db, `
      SELECT tasks.id, tasks.title, projects.name AS project,
             projects.id AS projectId, tasks.completed
      FROM tasks
      JOIN projects ON projects.id = tasks.project_id
      WHERE tasks.user_id = ? AND projects.user_id = ?
      ORDER BY tasks.id
    `, userId, userId),
    all(db,
      "SELECT id, title, category, date, color, content FROM notes WHERE user_id = ? ORDER BY id DESC",
      userId),
    all(db,
      "SELECT id, name, description, category FROM areas WHERE user_id = ? ORDER BY id",
      userId),
    all(db,
      "SELECT id, title, url, category FROM resources WHERE user_id = ? ORDER BY id",
      userId),
    first(db,
      "SELECT profile, theme FROM user_settings WHERE user_id = ?",
      userId),
    listConversations(db, userId),
    first(db,
      "SELECT value FROM user_workspace_meta WHERE user_id = ? AND key = 'initial_import_complete'",
      userId),
    first(db, `
      SELECT (
        (SELECT COUNT(*) FROM projects WHERE user_id = ?) +
        (SELECT COUNT(*) FROM tasks WHERE user_id = ?) +
        (SELECT COUNT(*) FROM notes WHERE user_id = ?) +
        (SELECT COUNT(*) FROM areas WHERE user_id = ?) +
        (SELECT COUNT(*) FROM resources WHERE user_id = ?) +
        (SELECT COUNT(*) FROM qassist_conversations WHERE user_id = ?)
      ) AS record_count
    `, userId, userId, userId, userId, userId, userId),
  ]);

  const activeConversationId = conversations[0]?.id ?? null;
  const messages = activeConversationId !== null
    ? await getConversationMessages(db, activeConversationId, userId)
    : [];

  return {
    projects,
    tasks: tasks.map((task) => ({ ...task, completed: Boolean(task.completed) })),
    notes,
    areas,
    resources,
    settings: savedSettings || { profile: "User", theme: "dark" },
    conversations,
    activeConversationId,
    messages,
    needsImport: !initialized && Number(count.record_count) === 0,
  };
}

async function saveSettings(db, input, userId) {
  const current = await first(
    db,
    "SELECT profile, theme FROM user_settings WHERE user_id = ?",
    userId,
  ) || { profile: "User", theme: "dark" };

  const profile = input.profile === undefined
    ? current.profile
    : requiredText(input.profile, "Profile name", { min: 1, max: 120 });
  const theme = input.theme === undefined
    ? current.theme
    : requiredText(input.theme, "Theme", { max: 10 });

  if (!["dark", "light"].includes(theme)) {
    throw new HttpError(400, "Theme must be either dark or light.");
  }

  await db.batch([
    statement(db, `
      INSERT INTO user_settings (user_id, profile, theme)
      VALUES (?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        profile = excluded.profile,
        theme = excluded.theme,
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    `, [userId, profile, theme]),
    metaStatement(db, userId, "initial_import_complete"),
  ]);

  return { profile, theme };
}

function requireArray(value, label) {
  if (!Array.isArray(value)) {
    throw new HttpError(400, `${label} must be an array.`);
  }
  return value;
}

async function nextId(db, table) {
  const allowedTables = new Set([
    "projects",
    "tasks",
    "notes",
    "areas",
    "resources",
    "qassist_conversations",
  ]);
  if (!allowedTables.has(table)) throw new Error("Invalid table name.");
  const row = await first(db, `
    SELECT MAX(
      COALESCE((SELECT MAX(id) FROM ${table}), 0),
      COALESCE((SELECT seq FROM sqlite_sequence WHERE name = ?), 0)
    ) AS last_id
  `, table);
  return Number(row?.last_id || 0) + 1;
}
async function allocateImportedId(
  db,
  table,
  requestedId,
  nextIdState,
  userId,
  forceReset,
  reservedIds,
  label,
) {
  let id;

  if (requestedId === undefined || requestedId === null) {
    id = nextIdState.value;

    while (reservedIds.has(id)) {
      id += 1;
    }

    nextIdState.value = id + 1;
  } else {
    id = Number(requestedId);

    if (!Number.isSafeInteger(id) || id < 1) {
      throw new HttpError(400, `${label} ID must be a positive integer.`);
    }
  }

  if (reservedIds.has(id)) {
    throw new HttpError(400, `Duplicate ${label} ID in imported data.`);
  }

  const existing = await first(
    db,
    `SELECT user_id FROM ${table} WHERE id = ?`,
    id,
  );

  const canReuseDuringReset =
    forceReset &&
    existing &&
    Number(existing.user_id) === userId;

  if (existing && !canReuseDuringReset) {
    id = nextIdState.value;

    while (reservedIds.has(id)) {
      id += 1;
    }

    nextIdState.value = id + 1;
  }

  reservedIds.add(id);

  return id;
}


function insertStatement(db, table, columns, values, userId, gateToken) {
  const names = [...columns, "user_id"].join(", ");
  const placeholders = [...values, userId].map(() => "?").join(", ");

  if (!gateToken) {
    return statement(
      db,
      `INSERT INTO ${table} (${names}) VALUES (${placeholders})`,
      [...values, userId],
    );
  }

  return statement(db, `
    INSERT INTO ${table} (${names})
    SELECT ${placeholders}
    WHERE EXISTS (
      SELECT 1 FROM user_workspace_meta
      WHERE user_id = ? AND key = 'initial_import_lock' AND value = ?
    )
  `, [...values, userId, userId, gateToken]);
}






async function buildImportStatements(
  db,
  input,
  { userId, gateToken, forceReset = false } = {},
) {
  if (!Number.isSafeInteger(userId) || userId < 1) {
    throw new Error("A valid user ID is required for workspace import.");
  }

  const projectInputs = requireArray(input.projects, "Projects");
  const taskInputs = requireArray(input.tasks, "Tasks");
  const noteInputs = requireArray(input.notes, "Notes");
  const areaInputs = requireArray(input.areas, "Areas");
  const resourceInputs = requireArray(input.resources, "Resources");
  const messageInputs = requireArray(input.messages || [], "Messages");

  const existingProjects = forceReset
    ? []
    : await all(db,
      "SELECT id, name FROM projects WHERE user_id = ? ORDER BY id",
      userId);

 
  const projectIds = new Map();
  const projectRows = [];

  const nextProject = {
    value: await nextId(db, "projects"),
  };

  const reservedProjectIds = new Set();

  for (const source of projectInputs) {
    const project = validateProject(source);

    const id = await allocateImportedId(
      db,
      "projects",
      source.id,
      nextProject,
      userId,
      forceReset,
      reservedProjectIds,
      "Project",
    );

    projectRows.push({
      id,
      ...project,
      status:
        optionalText(source.status, "Project status", 40) ||
        "Not Started",
    });

    if (source.id !== undefined && source.id !== null) {
      projectIds.set(String(source.id), id);
    }
  }

  const knownProjects = [...existingProjects, ...projectRows]
    .sort((left, right) => Number(left.id) - Number(right.id));

  const statements = [];

  for (const project of projectRows) {
    statements.push(insertStatement(
      db,
      "projects",
      ["id", "name", "category", "priority", "status"],
      [
        project.id,
        project.name,
        project.category,
        project.priority,
        project.status,
      ],
      userId,
      gateToken,
    ));
  }


  const nextTask = {
    value: await nextId(db, "tasks"),
  };

  const reservedTaskIds = new Set();

  for (const source of taskInputs) {
    const taskInput = { ...source };

    if (taskInput.projectId !== undefined) {
      taskInput.projectId =
        projectIds.get(String(taskInput.projectId)) ??
        taskInput.projectId;
    }

    const task = validateTask(taskInput, knownProjects);

    const id = await allocateImportedId(
      db,
      "tasks",
      source.id,
      nextTask,
      userId,
      forceReset,
      reservedTaskIds,
      "Task",
    );

    statements.push(insertStatement(
      db,
      "tasks",
      ["id", "title", "project_id", "completed"],
      [id, task.title, task.projectId, task.completed],
      userId,
      gateToken,
    ));
  }




  const nextNote = {
    value: await nextId(db, "notes"),
  };
  const reservedNoteIds = new Set();

  for (const source of noteInputs) {
    const note = validateNote(source);

    const id = await allocateImportedId(
      db,
      "notes",
      source.id,
      nextNote,
      userId,
      forceReset,
      reservedNoteIds,
      "Note",
    );

    statements.push(insertStatement(
      db,
      "notes",
      ["id", "title", "category", "date", "color", "content"],
      [id, note.title, note.category, note.date, note.color, note.content],
      userId,
      gateToken,
    ));
  }

  const nextArea = {
    value: await nextId(db, "areas"),
  };
  const reservedAreaIds = new Set();

  for (const source of areaInputs) {
    const area = validateArea(source);

    const id = await allocateImportedId(
      db,
      "areas",
      source.id,
      nextArea,
      userId,
      forceReset,
      reservedAreaIds,
      "Area",
    );

    statements.push(insertStatement(
      db,
      "areas",
      ["id", "name", "description", "category"],
      [id, area.name, area.description, area.category],
      userId,
      gateToken,
    ));
  }

  const nextResource = {
    value: await nextId(db, "resources"),
  };
  const reservedResourceIds = new Set();

  for (const source of resourceInputs) {
    const resource = validateResource(source);

    const id = await allocateImportedId(
      db,
      "resources",
      source.id,
      nextResource,
      userId,
      forceReset,
      reservedResourceIds,
      "Resource",
    );

    statements.push(insertStatement(
      db,
      "resources",
      ["id", "title", "url", "category"],
      [id, resource.title, resource.url, resource.category],
      userId,
      gateToken,
    ));
  }



  const settings = input.settings || {};
  const profile = requiredText(settings.profile || "User", "Profile name", {
    min: 1,
    max: 120,
  });
  const theme = requiredText(settings.theme || "dark", "Theme", { max: 10 });

  if (!["dark", "light"].includes(theme)) {
    throw new HttpError(400, "Theme must be either dark or light.");
  }

  if (gateToken) {
    statements.push(statement(db, `
      INSERT INTO user_settings (user_id, profile, theme)
      SELECT ?, ?, ?
      WHERE EXISTS (
        SELECT 1 FROM user_workspace_meta
        WHERE user_id = ? AND key = 'initial_import_lock' AND value = ?
      )
      ON CONFLICT(user_id) DO UPDATE SET
        profile = excluded.profile,
        theme = excluded.theme,
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    `, [userId, profile, theme, userId, gateToken]));
  } else {
    statements.push(statement(db, `
      INSERT INTO user_settings (user_id, profile, theme)
      VALUES (?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        profile = excluded.profile,
        theme = excluded.theme,
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    `, [userId, profile, theme]));
  }

  if (messageInputs.length > 0) {
    const conversationId = await nextId(db, "qassist_conversations");

    statements.push(insertStatement(
      db,
      "qassist_conversations",
      ["id", "title"],
      [conversationId, "QAssist"],
      userId,
      gateToken,
    ));

    for (const message of messageInputs) {
      if (!message || !["user", "assistant"].includes(message.type)) {
        throw new HttpError(400, "A QAssist message has an invalid type.");
      }

      const text = requiredText(message.text, "QAssist message", { max: 20000 });

      if (gateToken) {
        statements.push(statement(db, `
          INSERT INTO qassist_messages (conversation_id, role, text)
          SELECT ?, ?, ?
          WHERE EXISTS (
            SELECT 1 FROM qassist_conversations
            WHERE id = ? AND user_id = ?
          )
        `, [conversationId, message.type, text, conversationId, userId]));
      } else {
        statements.push(statement(db,
          "INSERT INTO qassist_messages (conversation_id, role, text) VALUES (?, ?, ?)",
          [conversationId, message.type, text]));
      }
    }
  }

  if (gateToken) {
    statements.push(statement(db, `
      INSERT INTO user_workspace_meta (user_id, key, value)
      SELECT ?, 'initial_import_complete', 'true'
      WHERE EXISTS (
        SELECT 1 FROM user_workspace_meta
        WHERE user_id = ?
          AND key = 'initial_import_lock'
          AND value = ?
      )
      ON CONFLICT(user_id, key) DO UPDATE SET
        value = excluded.value
    `, [userId, userId, gateToken]));
  } else {
    statements.push(
      metaStatement(db, userId, "initial_import_complete")
    );
  }

  

  return statements;
}

async function importWorkspace(db, input, userId) {
  const initialized = await first(db, `
    SELECT value FROM user_workspace_meta
    WHERE user_id = ? AND key = 'initial_import_complete'
  `, userId);

  const count = await first(db, `
    SELECT (
      (SELECT COUNT(*) FROM projects WHERE user_id = ?) +
      (SELECT COUNT(*) FROM tasks WHERE user_id = ?) +
      (SELECT COUNT(*) FROM notes WHERE user_id = ?) +
      (SELECT COUNT(*) FROM areas WHERE user_id = ?) +
      (SELECT COUNT(*) FROM resources WHERE user_id = ?) +
      (SELECT COUNT(*) FROM qassist_conversations WHERE user_id = ?)
    ) AS record_count
  `, userId, userId, userId, userId, userId, userId);

  if (initialized || Number(count.record_count) !== 0) {
    return { imported: false, reason: "database_not_empty" };
  }

  const token = crypto.randomUUID();
  const statements = [
    statement(db, `
      INSERT INTO user_workspace_meta (user_id, key, value)
      SELECT ?, 'initial_import_lock', ?
      WHERE NOT EXISTS (
        SELECT 1 FROM user_workspace_meta
        WHERE user_id = ? AND key IN ('initial_import_complete', 'initial_import_lock')
      )
      AND (
        (SELECT COUNT(*) FROM projects WHERE user_id = ?) +
        (SELECT COUNT(*) FROM tasks WHERE user_id = ?) +
        (SELECT COUNT(*) FROM notes WHERE user_id = ?) +
        (SELECT COUNT(*) FROM areas WHERE user_id = ?) +
        (SELECT COUNT(*) FROM resources WHERE user_id = ?) +
        (SELECT COUNT(*) FROM qassist_conversations WHERE user_id = ?)
      ) = 0
      ON CONFLICT(user_id, key) DO NOTHING
    `, [userId, token, userId, userId, userId, userId, userId, userId, userId]),
    ...await buildImportStatements(db, input, { userId, gateToken: token }),
    statement(db, `
      DELETE FROM user_workspace_meta
      WHERE user_id = ? AND key = 'initial_import_lock' AND value = ?
    `, [userId, token]),
  ];

  const results = await db.batch(statements);
  if (Number(results[0]?.meta?.changes || 0) === 0) {
    return { imported: false, reason: "database_not_empty" };
  }
  return { imported: true };
}

async function projectById(db, id, userId) {
  return first(db, `
    SELECT id, name, category, priority, status
    FROM projects WHERE id = ? AND user_id = ?
  `, id, userId);
}

async function taskById(db, id, userId) {
  const task = await first(db, `
    SELECT tasks.id, tasks.title, projects.name AS project,
           projects.id AS projectId, tasks.completed
    FROM tasks
    JOIN projects ON projects.id = tasks.project_id
    WHERE tasks.id = ? AND tasks.user_id = ? AND projects.user_id = ?
  `, id, userId, userId);
  return task ? { ...task, completed: Boolean(task.completed) } : undefined;
}

async function findConversationForChat(
  db,
  userId,
  requestedConversationId,
  { createNew = false } = {},
) {
  if (requestedConversationId !== undefined && requestedConversationId !== null && requestedConversationId !== "") {
    const id = recordId(requestedConversationId);
    const existing = await conversationById(db, id, userId);
    if (!existing) {
      throw new HttpError(404, "Conversation not found.");
    }
    return existing;
  }

  if (!createNew) {
    const latest = await first(db, `
      SELECT id FROM qassist_conversations
      WHERE user_id = ?
      ORDER BY updated_at DESC, id DESC
      LIMIT 1
    `, userId);

    if (latest) {
      return conversationById(db, Number(latest.id), userId);
    }
  }

  return null;
}

async function createConversationForChat(db, userId, initialTitle) {
  const result = await statement(db, `
    INSERT INTO qassist_conversations (user_id, title)
    VALUES (?, ?)
  `, [userId, initialTitle]).run();
  return conversationById(db, Number(result.meta.last_row_id), userId);
}

async function saveChatTurn(db, userId, conversation, userText, assistantText) {
  const conversationId = conversation.id;
  const shouldAutoTitle =
    conversation.messageCount === 0 &&
    (conversation.title === "New Chat" || conversation.title === "QAssist");
  const nextTitle = shouldAutoTitle ? deriveConversationTitle(userText) : conversation.title;

  await db.batch([
    statement(db, `
      INSERT INTO qassist_messages (conversation_id, role, text)
      SELECT ?, 'user', ?
      WHERE EXISTS (
        SELECT 1 FROM qassist_conversations WHERE id = ? AND user_id = ?
      )
    `, [conversationId, userText, conversationId, userId]),
    statement(db, `
      INSERT INTO qassist_messages (conversation_id, role, text)
      SELECT ?, 'assistant', ?
      WHERE EXISTS (
        SELECT 1 FROM qassist_conversations WHERE id = ? AND user_id = ?
      )
    `, [conversationId, assistantText, conversationId, userId]),
    statement(db, `
      UPDATE qassist_conversations
      SET title = ?,
          updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ? AND user_id = ?
    `, [nextTitle, conversationId, userId]),
    metaStatement(db, userId, "initial_import_complete"),
  ]);

  return conversationById(db, conversationId, userId);
}

async function readBody(request) {
  const contentLength = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_JSON_BODY_BYTES) {
    throw new HttpError(413, "Request payload is too large.");
  }

  let rawText;
  try {
    rawText = await request.text();
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "Unable to read request body.");
  }

  if (new TextEncoder().encode(rawText).length > MAX_JSON_BODY_BYTES) {
    throw new HttpError(413, "Request payload is too large.");
  }

  try {
    const body = JSON.parse(rawText);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new HttpError(400, "Request body must be a JSON object.");
    }
    return body;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (error instanceof SyntaxError) {
      throw new HttpError(400, "Request body must be valid JSON.");
    }
    throw error;
  }
}

function validateSameOrigin(request, env = {}) {
  if (!MUTATING_METHODS.has(request.method.toUpperCase())) return;

  const secFetchSite = request.headers.get("Sec-Fetch-Site");
  if (secFetchSite && secFetchSite.toLowerCase() === "cross-site") {
    throw new HttpError(403, "Cross-origin request rejected.");
  }

  const originHeader = request.headers.get("Origin");
  if (!originHeader) return;

  let originUrl;
  let requestUrl;
  try {
    originUrl = new URL(originHeader);
    requestUrl = new URL(request.url);
  } catch {
    throw new HttpError(403, "Cross-origin request rejected.");
  }

  if (originUrl.origin === requestUrl.origin) return;

  if (
    requestUrl.protocol === "http:" &&
    LOOPBACK_HOSTS.has(requestUrl.hostname) &&
    LOOPBACK_HOSTS.has(originUrl.hostname)
  ) {
    return;
  }

  const allowedOrigins = String(env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  if (allowedOrigins.includes(originUrl.origin)) return;

  throw new HttpError(403, "Cross-origin request rejected.");
}

function getCookie(request, name) {
  const cookieHeader = request.headers.get("Cookie") || "";
  const cookie = cookieHeader
    .split(";")
    .map((item) => item.trim())
    .find((item) => item.startsWith(`${name}=`));
  return cookie ? cookie.slice(name.length + 1) : "";
}

function isHttpsRequest(request) {
  try {
    const url = new URL(request.url);
    if (url.protocol === "https:") return true;
  } catch {
    // Fall back to forwarded protocol header if URL parsing fails.
  }
  const forwardedProto = request.headers.get("x-forwarded-proto");
  return forwardedProto?.split(",")[0]?.trim().toLowerCase() === "https";
}

function sessionCookie(token, request) {
  const parts = [
    `rf_session=${token}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${SESSION_DURATION_MS / 1000}`,
  ];
  if (isHttpsRequest(request)) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

function clearSessionCookie(request) {
  const parts = [
    "rf_session=",
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    "Max-Age=0",
  ];
  if (isHttpsRequest(request)) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

async function createSession(db, userId) {
  const token = createSessionToken();
  const tokenHash = await hashSessionToken(token);
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS).toISOString();

  await db.batch([
    statement(db, "DELETE FROM sessions WHERE expires_at <= ?", [now]),
    statement(db, `
      INSERT INTO sessions (user_id, token_hash, expires_at)
      VALUES (?, ?, ?)
    `, [userId, tokenHash, expiresAt]),
  ]);

  return token;
}

async function getAuthenticatedUser(request, db) {
  const token = getCookie(request, "rf_session");
  if (!token) return null;

  let tokenHash;
  try {
    tokenHash = await hashSessionToken(token);
  } catch {
    return null;
  }

  const now = new Date().toISOString();
  return first(db, `
    SELECT users.id, users.email, users.display_name AS displayName
    FROM sessions
    JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `, tokenHash, now);
}

async function claimLegacyWorkspace(db, userId) {
  const tables = [
    "projects",
    "tasks",
    "notes",
    "areas",
    "resources",
    "qassist_conversations",
  ];

  const statements = [
    statement(db, `
      INSERT INTO legacy_workspace_claim (id, claimed_by_user_id)
      SELECT 1, ?
      WHERE NOT EXISTS (
        SELECT 1 FROM legacy_workspace_claim WHERE id = 1
      )
    `, [userId]),
    statement(db, `
  INSERT INTO user_workspace_meta (user_id, key, value)
  SELECT ?, key, value
  FROM workspace_meta
  WHERE EXISTS (
    SELECT 1 FROM legacy_workspace_claim
    WHERE id = 1 AND claimed_by_user_id = ?
  )
 ON CONFLICT(user_id, key) DO NOTHING
`, [userId, userId]),
  ];

 

  for (const table of tables) {
    statements.push(statement(db, `
      UPDATE ${table}
      SET user_id = ?
      WHERE user_id IS NULL
        AND EXISTS (
          SELECT 1 FROM legacy_workspace_claim
          WHERE id = 1 AND claimed_by_user_id = ?
        )
    `, [userId, userId]));
  }

  statements.push(statement(db, `
    UPDATE user_settings
    SET user_id = ?
    WHERE user_id IS NULL
      AND EXISTS (
        SELECT 1 FROM legacy_workspace_claim
        WHERE id = 1 AND claimed_by_user_id = ?
      )
  `, [userId, userId]));

  const results = await db.batch(statements);
  return Number(results[0]?.meta?.changes || 0) === 1;
}

async function register(request, db) {
  const body = await readBody(request);
  const email = requiredText(body.email, "Email", { min: 3, max: 254 }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpError(400, "Enter a valid email address.");
  }
  const displayName = requiredText(body.displayName, "Display name", {
    min: 1,
    max: 120,
  });
  if (typeof body.password !== "string" || body.password.length < 8 || body.password.length > 128) {
    throw new HttpError(400, "Password must contain between 8 and 128 characters.");
  }

  const existingUser = await first(db, "SELECT id FROM users WHERE email = ?", email);
  if (existingUser) {
    throw new HttpError(409, "An account with this email already exists.");
  }

  const passwordHash = await hashPassword(body.password);
  let result;
  try {
    result = await statement(db, `
      INSERT INTO users (email, display_name, password_hash)
      VALUES (?, ?, ?)
    `, [email, displayName, passwordHash]).run();
  } catch (error) {
    const errorMessage = `${error?.message || ""} ${error?.cause?.message || ""}`;
    if (/UNIQUE constraint failed:\s*users\.email/i.test(errorMessage)) {
      throw new HttpError(409, "An account with this email already exists.");
    }
    throw error;
  }

  const userId = Number(result.meta.last_row_id);
  let token;
  try {
    await claimLegacyWorkspace(db, userId);
    token = await createSession(db, userId);
  } catch (error) {
    // Clean up partially created user if claim or session creation fails.
    await statement(db, "DELETE FROM users WHERE id = ?", [userId]).run().catch(() => {});
    throw error;
  }

  return jsonResponse(
    {
      message: "Account created successfully.",
      user: { id: userId, email, displayName },
    },
    201,
    { "Set-Cookie": sessionCookie(token, request) },
  );
}

async function login(request, db) {
  const body = await readBody(request);
  const email = requiredText(body.email, "Email", { min: 3, max: 254 }).toLowerCase();
  if (typeof body.password !== "string" || body.password.length === 0) {
    throw new HttpError(400, "Password is required.");
  }
  const password = body.password;

  const user = await first(db, `
    SELECT id, email, display_name AS displayName, password_hash
    FROM users WHERE email = ?
  `, email);

  if (!user || !(await verifyPassword(password, user.password_hash))) {
    throw new HttpError(401, "Email or password is incorrect.");
  }

  const token = await createSession(db, Number(user.id));
  return jsonResponse(
    {
      message: "Logged in successfully.",
      user: { id: user.id, email: user.email, displayName: user.displayName },
    },
    200,
    { "Set-Cookie": sessionCookie(token, request) },
  );
}

async function logout(request, db) {
  const token = getCookie(request, "rf_session");
  if (token) {
    try {
      const tokenHash = await hashSessionToken(token);
      await statement(db, "DELETE FROM sessions WHERE token_hash = ?", [tokenHash]).run();
    } catch {
      // Always clear the browser cookie, even if its token is malformed.
    }
  }
  return jsonResponse(
    { message: "Logged out successfully." },
    200,
    { "Set-Cookie": clearSessionCookie(request) },
  );
}

async function requireAuthenticatedUser(request, db) {
  const hasCookie = Boolean(getCookie(request, "rf_session"));
  const user = await getAuthenticatedUser(request, db);
  if (!user) {
    throw new HttpError(
      401,
      "Please log in to continue.",
      hasCookie ? { "Set-Cookie": clearSessionCookie(request) } : {},
    );
  }
  return user;
}

async function resetWorkspace(db, userId, payload) {
  const resetData = {
    projects: payload.projects,
    tasks: payload.tasks,
    notes: payload.notes,
    areas: payload.areas,
    resources: payload.resources,
    messages: [],
    settings: { profile: "User", theme: "dark" },
  };

  const statements = await buildImportStatements(db, resetData, {
    userId,
    forceReset: true,
  });

  await db.batch([
    statement(db, "DELETE FROM qassist_conversations WHERE user_id = ?", [userId]),
    statement(db, "DELETE FROM tasks WHERE user_id = ?", [userId]),
    statement(db, "DELETE FROM projects WHERE user_id = ?", [userId]),
    statement(db, "DELETE FROM notes WHERE user_id = ?", [userId]),
    statement(db, "DELETE FROM areas WHERE user_id = ?", [userId]),
    statement(db, "DELETE FROM resources WHERE user_id = ?", [userId]),
    statement(db, "DELETE FROM user_settings WHERE user_id = ?", [userId]),
    ...statements,
  ]);

  return getWorkspace(db, userId);
}

async function handleApiRequest(request, env, options = {}) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();
  const db = env.DB;

  if (!db) throw new Error("D1 database binding DB is not configured.");
  if (method === "OPTIONS") return noContent();
  validateSameOrigin(request, env);

  if (path === "/api/health") {
    if (method !== "GET") return methodNotAllowed(["GET"]);
    await first(db, "SELECT 1");
    return jsonResponse({ status: "ok", database: "connected" });
  }

  // Public authentication routes.
  if (path === "/api/auth/register") {
    if (method !== "POST") return methodNotAllowed(["POST"]);
    return register(request, db);
  }
  if (path === "/api/auth/login") {
    if (method !== "POST") return methodNotAllowed(["POST"]);
    return login(request, db);
  }
  if (path === "/api/auth/logout") {
    if (method !== "POST") return methodNotAllowed(["POST"]);
    return logout(request, db);
  }

  // All routes below this point require a valid session.
  const user = await requireAuthenticatedUser(request, db);
  const userId = Number(user.id);

  if (path === "/api/auth/me") {
    if (method !== "GET") return methodNotAllowed(["GET"]);
    return jsonResponse({ user });
  }

  if (path === "/api/workspace") {
    if (method !== "GET") return methodNotAllowed(["GET"]);
    return jsonResponse(await getWorkspace(db, userId));
  }
  if (path === "/api/workspace/import") {
    if (method !== "POST") return methodNotAllowed(["POST"]);
    return jsonResponse(await importWorkspace(
      db,
      (await readBody(request)) || {},
      userId,
    ));
  }
  if (path === "/api/workspace/reset") {
    if (method !== "POST") return methodNotAllowed(["POST"]);
    return jsonResponse(await resetWorkspace(
      db,
      userId,
      (await readBody(request)) || {},
    ));
  }

  if (path === "/api/projects") {
    if (method === "GET") {
      return jsonResponse((await getWorkspace(db, userId)).projects);
    }
    if (method === "POST") {
      const project = validateProject((await readBody(request)) || {});
      const results = await db.batch([
        statement(db, `
          INSERT INTO projects (name, category, priority, status, user_id)
          VALUES (?, ?, ?, 'Not Started', ?)
        `, [project.name, project.category, project.priority, userId]),
        metaStatement(db, userId, "initial_import_complete"),
      ]);
      return jsonResponse(
        await projectById(db, Number(results[0].meta.last_row_id), userId),
        201,
      );
    }
    return methodNotAllowed(["GET", "POST"]);
  }

  let match = path.match(/^\/api\/projects\/([^/]+)$/);
  if (match) {
    if (method === "PUT") {
      const id = recordId(match[1]);
      if (!await projectById(db, id, userId)) {
        throw new HttpError(404, "Project not found.");
      }
      const project = validateProject((await readBody(request)) || {});
      const results = await db.batch([
        statement(db, `
          UPDATE projects
          SET name = ?, category = ?, priority = ?,
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          WHERE id = ? AND user_id = ?
        `, [project.name, project.category, project.priority, id, userId]),
        metaStatement(db, userId, "initial_import_complete"),
      ]);
      if (Number(results[0].meta.changes) === 0) {
        throw new HttpError(404, "Project not found.");
      }
      return jsonResponse(await projectById(db, id, userId));
    }
    if (method === "DELETE") {
      const id = recordId(match[1]);
      const results = await db.batch([
        statement(db, "DELETE FROM projects WHERE id = ? AND user_id = ?", [id, userId]),
        metaStatement(db, userId, "initial_import_complete"),
      ]);
      if (Number(results[0].meta.changes) === 0) {
        throw new HttpError(404, "Project not found.");
      }
      return noContent();
    }
    return methodNotAllowed(["PUT", "DELETE"]);
  }

  if (path === "/api/tasks") {
    if (method === "GET") {
      return jsonResponse((await getWorkspace(db, userId)).tasks);
    }
    if (method === "POST") {
      const input = (await readBody(request)) || {};
      const projects = await all(db,
        "SELECT id, name FROM projects WHERE user_id = ? ORDER BY id",
        userId);
      const task = validateTask(input, projects);
      const results = await db.batch([
        statement(db, `
          INSERT INTO tasks (title, project_id, completed, user_id)
          VALUES (?, ?, ?, ?)
        `, [task.title, task.projectId, task.completed, userId]),
        metaStatement(db, userId, "initial_import_complete"),
      ]);
      return jsonResponse(
        await taskById(db, Number(results[0].meta.last_row_id), userId),
        201,
      );
    }
    return methodNotAllowed(["GET", "POST"]);
  }

  match = path.match(/^\/api\/tasks\/([^/]+)$/);
  if (match) {
    if (method === "PUT") {
      const id = recordId(match[1]);
      const current = await taskById(db, id, userId);
      if (!current) throw new HttpError(404, "Task not found.");
      const input = (await readBody(request)) || {};
      const projects = await all(db,
        "SELECT id, name FROM projects WHERE user_id = ? ORDER BY id",
        userId);
      const task = validateTask({
        title: input.title ?? current.title,
        projectId: input.projectId ?? current.projectId,
        completed: input.completed ?? current.completed,
      }, projects);
      const results = await db.batch([
        statement(db, `
          UPDATE tasks
          SET title = ?, project_id = ?, completed = ?,
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          WHERE id = ? AND user_id = ?
        `, [task.title, task.projectId, task.completed, id, userId]),
        metaStatement(db, userId, "initial_import_complete"),
      ]);
      if (Number(results[0].meta.changes) === 0) {
        throw new HttpError(404, "Task not found.");
      }
      return jsonResponse(await taskById(db, id, userId));
    }
    if (method === "DELETE") {
      const id = recordId(match[1]);
      const results = await db.batch([
        statement(db, "DELETE FROM tasks WHERE id = ? AND user_id = ?", [id, userId]),
        metaStatement(db, userId, "initial_import_complete"),
      ]);
      if (Number(results[0].meta.changes) === 0) {
        throw new HttpError(404, "Task not found.");
      }
      return noContent();
    }
    return methodNotAllowed(["PUT", "DELETE"]);
  }

  if (path === "/api/notes") {
    if (method === "GET") {
      return jsonResponse((await getWorkspace(db, userId)).notes);
    }
    if (method === "POST") {
      const note = validateNote((await readBody(request)) || {});
      const results = await db.batch([
        statement(db, `
          INSERT INTO notes (title, category, date, color, content, user_id)
          VALUES (?, ?, ?, ?, ?, ?)
        `, [note.title, note.category, note.date, note.color, note.content, userId]),
        metaStatement(db, userId, "initial_import_complete"),
      ]);
      const saved = await first(db, `
        SELECT id, title, category, date, color, content
        FROM notes WHERE id = ? AND user_id = ?
      `, Number(results[0].meta.last_row_id), userId);
      return jsonResponse(saved, 201);
    }
    return methodNotAllowed(["GET", "POST"]);
  }

  match = path.match(/^\/api\/notes\/([^/]+)$/);
  if (match) {
    if (method === "PUT") {
      const id = recordId(match[1]);
      const current = await first(db,
        "SELECT * FROM notes WHERE id = ? AND user_id = ?",
        id, userId);
      if (!current) throw new HttpError(404, "Note not found.");
      const input = (await readBody(request)) || {};
      const note = validateNote({
        title: input.title ?? current.title,
        category: input.category ?? current.category,
        date: input.date ?? current.date,
        color: input.color ?? current.color,
        content: input.content ?? current.content,
      });
      const results = await db.batch([
        statement(db, `
          UPDATE notes
          SET title = ?, category = ?, date = ?, color = ?, content = ?,
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          WHERE id = ? AND user_id = ?
        `, [note.title, note.category, note.date, note.color, note.content, id, userId]),
        metaStatement(db, userId, "initial_import_complete"),
      ]);
      if (Number(results[0].meta.changes) === 0) {
        throw new HttpError(404, "Note not found.");
      }
      return jsonResponse(await first(db, `
        SELECT id, title, category, date, color, content
        FROM notes WHERE id = ? AND user_id = ?
      `, id, userId));
    }
    if (method === "DELETE") {
      const id = recordId(match[1]);
      const results = await db.batch([
        statement(db, "DELETE FROM notes WHERE id = ? AND user_id = ?", [id, userId]),
        metaStatement(db, userId, "initial_import_complete"),
      ]);
      if (Number(results[0].meta.changes) === 0) {
        throw new HttpError(404, "Note not found.");
      }
      return noContent();
    }
    return methodNotAllowed(["PUT", "DELETE"]);
  }

  if (path === "/api/areas") {
    if (method === "GET") {
      return jsonResponse((await getWorkspace(db, userId)).areas);
    }
    if (method === "POST") {
      const area = validateArea((await readBody(request)) || {});
      const results = await db.batch([
        statement(db, `
          INSERT INTO areas (name, description, category, user_id)
          VALUES (?, ?, ?, ?)
        `, [area.name, area.description, area.category, userId]),
        metaStatement(db, userId, "initial_import_complete"),
      ]);
      const saved = await first(db, `
        SELECT id, name, description, category
        FROM areas WHERE id = ? AND user_id = ?
      `, Number(results[0].meta.last_row_id), userId);
      return jsonResponse(saved, 201);
    }
    return methodNotAllowed(["GET", "POST"]);
  }

  match = path.match(/^\/api\/areas\/([^/]+)$/);
  if (match) {
    if (method === "PUT") {
      const id = recordId(match[1]);
      const current = await first(db,
        "SELECT * FROM areas WHERE id = ? AND user_id = ?",
        id, userId);
      if (!current) throw new HttpError(404, "Area not found.");
      const input = (await readBody(request)) || {};
      const area = validateArea({
        name: input.name ?? current.name,
        description: input.description ?? current.description,
        category: input.category ?? current.category,
      });
      const results = await db.batch([
        statement(db, `
          UPDATE areas
          SET name = ?, description = ?, category = ?,
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          WHERE id = ? AND user_id = ?
        `, [area.name, area.description, area.category, id, userId]),
        metaStatement(db, userId, "initial_import_complete"),
      ]);
      if (Number(results[0].meta.changes) === 0) {
        throw new HttpError(404, "Area not found.");
      }
      return jsonResponse({ id, ...area });
    }
    if (method === "DELETE") {
      const id = recordId(match[1]);
      const results = await db.batch([
        statement(db, "DELETE FROM areas WHERE id = ? AND user_id = ?", [id, userId]),
        metaStatement(db, userId, "initial_import_complete"),
      ]);
      if (Number(results[0].meta.changes) === 0) {
        throw new HttpError(404, "Area not found.");
      }
      return noContent();
    }
    return methodNotAllowed(["PUT", "DELETE"]);
  }

  if (path === "/api/resources") {
    if (method === "GET") {
      return jsonResponse((await getWorkspace(db, userId)).resources);
    }
    if (method === "POST") {
      const resource = validateResource((await readBody(request)) || {});
      const results = await db.batch([
        statement(db, `
          INSERT INTO resources (title, url, category, user_id)
          VALUES (?, ?, ?, ?)
        `, [resource.title, resource.url, resource.category, userId]),
        metaStatement(db, userId, "initial_import_complete"),
      ]);
      const saved = await first(db, `
        SELECT id, title, url, category
        FROM resources WHERE id = ? AND user_id = ?
      `, Number(results[0].meta.last_row_id), userId);
      return jsonResponse(saved, 201);
    }
    return methodNotAllowed(["GET", "POST"]);
  }

  match = path.match(/^\/api\/resources\/([^/]+)$/);
  if (match) {
    if (method === "PUT") {
      const id = recordId(match[1]);
      const current = await first(db,
        "SELECT * FROM resources WHERE id = ? AND user_id = ?",
        id, userId);
      if (!current) throw new HttpError(404, "Resource not found.");
      const input = (await readBody(request)) || {};
      const resource = validateResource({
        title: input.title ?? current.title,
        url: input.url ?? current.url,
        category: input.category ?? current.category,
      });
      const results = await db.batch([
        statement(db, `
          UPDATE resources
          SET title = ?, url = ?, category = ?,
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          WHERE id = ? AND user_id = ?
        `, [resource.title, resource.url, resource.category, id, userId]),
        metaStatement(db, userId, "initial_import_complete"),
      ]);
      if (Number(results[0].meta.changes) === 0) {
        throw new HttpError(404, "Resource not found.");
      }
      return jsonResponse({ id, ...resource });
    }
    if (method === "DELETE") {
      const id = recordId(match[1]);
      const results = await db.batch([
        statement(db, "DELETE FROM resources WHERE id = ? AND user_id = ?", [id, userId]),
        metaStatement(db, userId, "initial_import_complete"),
      ]);
      if (Number(results[0].meta.changes) === 0) {
        throw new HttpError(404, "Resource not found.");
      }
      return noContent();
    }
    return methodNotAllowed(["PUT", "DELETE"]);
  }

  if (path === "/api/settings") {
    if (method === "GET") {
      return jsonResponse(
        await first(db,
          "SELECT profile, theme FROM user_settings WHERE user_id = ?",
          userId) || { profile: "User", theme: "dark" },
      );
    }
    if (method === "PUT") {
      return jsonResponse(await saveSettings(
        db,
        (await readBody(request)) || {},
        userId,
      ));
    }
    return methodNotAllowed(["GET", "PUT"]);
  }

  if (path === "/api/conversations") {
    if (method === "GET") {
      return jsonResponse(await listConversations(db, userId));
    }
    if (method === "POST") {
      const body = (await readBody(request)) || {};
      const title = body.title === undefined
        ? "New Chat"
        : requiredText(body.title, "Conversation title", { min: 1, max: 120 });
      const results = await db.batch([
        statement(db, `
          INSERT INTO qassist_conversations (user_id, title)
          VALUES (?, ?)
        `, [userId, title]),
        metaStatement(db, userId, "initial_import_complete"),
      ]);
      return jsonResponse(
        await conversationById(db, Number(results[0].meta.last_row_id), userId),
        201,
      );
    }
    return methodNotAllowed(["GET", "POST"]);
  }

  match = path.match(/^\/api\/conversations\/([^/]+)$/);
  if (match) {
    const id = recordId(match[1]);
    if (method === "GET") {
      const conversation = await conversationById(db, id, userId);
      if (!conversation) throw new HttpError(404, "Conversation not found.");
      const messages = await getConversationMessages(db, id, userId);
      return jsonResponse({ conversation, messages });
    }
    if (method === "PUT") {
      const body = (await readBody(request)) || {};
      const title = requiredText(body.title, "Conversation title", { min: 1, max: 120 });
      const results = await db.batch([
        statement(db, `
          UPDATE qassist_conversations
          SET title = ?,
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          WHERE id = ? AND user_id = ?
        `, [title, id, userId]),
        metaStatement(db, userId, "initial_import_complete"),
      ]);
      if (Number(results[0].meta.changes) === 0) {
        throw new HttpError(404, "Conversation not found.");
      }
      return jsonResponse(await conversationById(db, id, userId));
    }
    if (method === "DELETE") {
      const results = await db.batch([
        statement(db,
          "DELETE FROM qassist_conversations WHERE id = ? AND user_id = ?",
          [id, userId]),
        metaStatement(db, userId, "initial_import_complete"),
      ]);
      if (Number(results[0].meta.changes) === 0) {
        throw new HttpError(404, "Conversation not found.");
      }
      return noContent();
    }
    return methodNotAllowed(["GET", "PUT", "DELETE"]);
  }

  if (path === "/api/messages") {
    if (method === "GET") {
      return jsonResponse((await getWorkspace(db, userId)).messages);
    }
    if (method === "DELETE") {
      await db.batch([
        statement(db,
          "DELETE FROM qassist_conversations WHERE user_id = ?",
          [userId]),
        metaStatement(db, userId, "initial_import_complete"),
      ]);
      return noContent();
    }
    return methodNotAllowed(["GET", "DELETE"]);
  }

  if (path === "/api/chat") {
    if (method !== "POST") return methodNotAllowed(["POST"]);
    const body = (await readBody(request)) || {};
    const message = requiredText(body.message, "Message", { max: 20000 });
    const hasConversationParam = body.conversationId !== undefined && body.conversationId !== null && body.conversationId !== "";
    let conversation = await findConversationForChat(
      db,
      userId,
      body.conversationId,
      { createNew: body.newConversation === true },
    );
    const history = conversation
      ? await getConversationMessages(db, conversation.id, userId)
      : [];
    const workspaceContext = await selectWorkspaceContext(db, userId, message);

    const generateAIResponse = options.generateAIResponse ||
      createGeminiResponder(env, options.fetchImpl);

    try {
      const reply = await generateAIResponse(message, {
        history,
        workspaceContext,
        conversationId: conversation?.id ?? null,
        userId,
      });
      if (typeof reply !== "string" || !reply.trim()) {
        throw new Error("QAssist returned an empty response.");
      }
      const trimmedReply = reply.trim();
      if (!conversation) {
        conversation = await createConversationForChat(
          db,
          userId,
          deriveConversationTitle(message),
        );
      }
      const updatedConversation = await saveChatTurn(db, userId, conversation, message, trimmedReply);
      if (hasConversationParam || body.includeConversation === true) {
        return jsonResponse(
          {
            reply: trimmedReply,
            conversationId: updatedConversation.id,
            conversation: updatedConversation,
          },
          200,
          { "X-Conversation-Id": String(updatedConversation.id) },
        );
      }
      return jsonResponse(
        { reply: trimmedReply },
        200,
        { "X-Conversation-Id": String(updatedConversation.id) },
      );
    } catch (error) {
      const status = [429, 503, 504].includes(error?.status) ? error.status : 503;
      const publicMessage = error?.isQAssistError || error?.status === 503
        ? error.message
        : "QAssist is temporarily unavailable. Please try again shortly.";
      if (error?.status !== 503 && !error?.isQAssistError) {
        console.error("Gemini API Error:", error?.message || "Unknown error");
      }
      return jsonResponse({ error: publicMessage }, status);
    }
  }

  return jsonResponse({ error: "API endpoint not found." }, 404);
}

export async function handleRequest(request, env, options = {}) {
  let path = "";
  try {
    path = new URL(request.url).pathname;
  } catch {
    return jsonResponse({ error: "Invalid request URL." }, 400);
  }

  if (path === "/api" || path.startsWith("/api/")) {
    try {
      return await handleApiRequest(request, env, options);
    } catch (error) {
      if (error instanceof HttpError) {
        return jsonResponse({ error: error.message }, error.status, error.headers);
      }
      if (error instanceof SyntaxError) {
        return jsonResponse({ error: "Request body must be valid JSON." }, 400);
      }
      console.error("Request failed:", error?.message || error);
      return jsonResponse({ error: "An unexpected server error occurred." }, 500);
    }
  }

  if (env.ASSETS) {
    return applySecurityHeaders(await env.ASSETS.fetch(request));
  }
  return applySecurityHeaders(new Response("Not found", { status: 404 }));
}

export default {
  fetch(request, env) {
    return handleRequest(request, env);
  },
};
