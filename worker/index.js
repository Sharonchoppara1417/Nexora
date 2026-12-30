
import {
  ALLOWED_ATTACHMENT_TYPES,
  ATTACHMENT_ENTITY_TYPES,
  buildStorageKey,
  matchesMagicBytes,
  resolveMaxAttachmentBytes,
  sanitizeFileName,
} from "./attachments.js";
import {
  hashPassword,
  verifyPassword,
  createSessionToken,
  hashSessionToken,
} from "./auth.js";
import {
  buildWorkspaceReferences,
  createGeminiNoteSummarizer,
  createGeminiProjectPlanner,
  createGeminiResponder,
  deriveConversationTitle,
  MAX_SUMMARIZE_NOTE_CHARS,
  parseNoteSummaryResponse,
  parseProjectPlanResponse,
  selectWorkspaceContext,
} from "./qassist.js";
import {
  addUtcDays,
  computeRemindAtIso,
  generateOccurrenceDates,
  isValidTimeZone,
  RECURRENCE_FREQUENCIES,
  RECURRENCE_STATUSES,
  REMINDER_STATUSES,
  todayInTimeZone,
} from "./recurrence.js";

const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_JSON_BODY_BYTES = 1024 * 1024;
const MAX_SEARCH_QUERY_LENGTH = 120;
const SEARCH_CATEGORY_LIMIT = 8;
const TASK_STATUSES = new Set(["To Do", "In Progress", "Done"]);
const TASK_PRIORITIES = new Set(["Low", "Medium", "High"]);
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

function optionalDueDate(value) {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  if (typeof value !== "string") {
    throw new HttpError(400, "Due date must be a valid YYYY-MM-DD date string.");
  }
  const trimmed = value.trim();
  if (!trimmed) return null;

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) {
    throw new HttpError(400, "Due date must use YYYY-MM-DD format.");
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new HttpError(400, "Due date is not a valid calendar date.");
  }

  return trimmed;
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

function validateTaskStatus(value, fallbackCompleted = 0) {
  if (value === undefined || value === null || value === "") {
    return fallbackCompleted ? "Done" : "To Do";
  }
  if (typeof value !== "string" || !TASK_STATUSES.has(value)) {
    throw new HttpError(400, "Task status must be To Do, In Progress, or Done.");
  }
  return value;
}

function validateTaskPriority(value) {
  if (value === undefined || value === null || value === "") {
    return "Medium";
  }
  if (typeof value !== "string" || !TASK_PRIORITIES.has(value)) {
    throw new HttpError(400, "Task priority must be Low, Medium, or High.");
  }
  return value;
}

function validateTask(input, projects, currentTask = null) {
  let completed;
  let status;

  if (input.status !== undefined) {
    status = validateTaskStatus(input.status);
    completed = status === "Done" ? 1 : 0;
  } else if (input.completed !== undefined) {
    completed = booleanValue(input.completed, "Task completion");
    if (completed) {
      status = "Done";
    } else {
      status = currentTask?.status && currentTask.status !== "Done"
        ? validateTaskStatus(currentTask.status, 0)
        : "To Do";
    }
  } else {
    completed = currentTask ? (currentTask.completed ? 1 : 0) : 0;
    status = currentTask ? validateTaskStatus(currentTask.status, completed) : "To Do";
  }

  return {
    title: requiredText(input.title, "Task title", { min: 2, max: 240 }),
    projectId: getProjectId(input, projects),
    completed,
    status,
    priority: validateTaskPriority(
      input.priority !== undefined ? input.priority : currentTask?.priority,
    ),
    dueDate: optionalDueDate(input.dueDate),
    isSkipped: input.isSkipped === undefined
      ? (currentTask?.isSkipped ? 1 : 0)
      : booleanValue(input.isSkipped, "Task skipped flag"),
  };
}

function validateRecurrenceInput(input, fallbackStartDate = null) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new HttpError(400, "Recurrence configuration must be an object.");
  }

  const frequency = typeof input.frequency === "string"
    ? input.frequency.trim().toLowerCase()
    : "";
  if (!RECURRENCE_FREQUENCIES.has(frequency)) {
    throw new HttpError(400, "Recurrence frequency must be daily, weekly, or monthly.");
  }

  const rawInterval = input.intervalCount === undefined ? 1 : Number(input.intervalCount);
  if (!Number.isInteger(rawInterval) || rawInterval < 1 || rawInterval > 365) {
    throw new HttpError(400, "Recurrence interval must be an integer between 1 and 365.");
  }

  const startDate = optionalDueDate(input.startDate) || fallbackStartDate;
  if (!startDate) {
    throw new HttpError(400, "Recurrence start date is required in YYYY-MM-DD format.");
  }

  const endDate = optionalDueDate(input.endDate);
  if (endDate && endDate < startDate) {
    throw new HttpError(400, "Recurrence end date must be on or after the start date.");
  }

  const status = input.status === undefined
    ? "active"
    : String(input.status).trim().toLowerCase();
  if (!RECURRENCE_STATUSES.has(status)) {
    throw new HttpError(400, "Recurrence status must be active, paused, or stopped.");
  }

  return {
    frequency,
    intervalCount: rawInterval,
    startDate,
    endDate,
    status,
  };
}

function validateReminderOffset(value) {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  const minutes = Number(value);
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 43200) {
    throw new HttpError(400, "Reminder timing must be between 0 and 43200 minutes.");
  }
  return minutes;
}

async function getUserTimeZone(db, userId) {
  const row = await first(
    db,
    "SELECT timezone FROM user_settings WHERE user_id = ?",
    userId,
  );
  return row?.timezone && isValidTimeZone(row.timezone) ? row.timezone : "UTC";
}

async function materializeUserRecurrences(db, userId) {
  const timeZone = await getUserTimeZone(db, userId);
  const horizonDate = addUtcDays(todayInTimeZone(timeZone), 30);

  const recurrences = await all(db, `
    SELECT
      r.id AS recurrenceId,
      r.template_task_id AS templateTaskId,
      r.frequency,
      r.interval_count AS intervalCount,
      r.start_date AS startDate,
      r.end_date AS endDate,
      t.title,
      t.project_id AS projectId,
      t.priority
    FROM task_recurrences r
    JOIN tasks t ON t.id = r.template_task_id
    WHERE r.user_id = ? AND t.user_id = ? AND t.deleted_at IS NULL AND r.status = 'active'
  `, userId, userId);

  if (recurrences.length === 0) return;

  const statements = [];
  for (const rec of recurrences) {
    const dates = generateOccurrenceDates({
      frequency: rec.frequency,
      intervalCount: Number(rec.intervalCount || 1),
      startDate: rec.startDate,
      endDate: rec.endDate,
      horizonDate,
    });

    for (const occDate of dates) {
      statements.push(statement(db, `
        INSERT OR IGNORE INTO tasks (
          title, project_id, completed, status, priority,
          due_date, recurrence_id, occurrence_date, is_skipped, user_id
        )
        VALUES (?, ?, 0, 'To Do', ?, ?, ?, ?, 0, ?)
      `, [
        rec.title,
        rec.projectId,
        rec.priority || "Medium",
        occDate,
        rec.recurrenceId,
        occDate,
        userId,
      ]));
    }
  }

  if (statements.length > 0) {
    await db.batch(statements);
  }
}

async function syncTaskReminder(db, userId, taskId, dueDate, offsetMinutes, timeZone) {
  if (offsetMinutes === null || !dueDate) {
    await statement(
      db,
      "DELETE FROM task_reminders WHERE task_id = ? AND user_id = ?",
      [taskId, userId],
    ).run();
    return;
  }

  const remindAt = computeRemindAtIso(dueDate, offsetMinutes, timeZone);
  await statement(db, `
    INSERT INTO task_reminders (user_id, task_id, offset_minutes, remind_at, status)
    VALUES (?, ?, ?, ?, 'pending')
    ON CONFLICT(task_id) DO UPDATE SET
      offset_minutes = excluded.offset_minutes,
      remind_at = excluded.remind_at,
      status = CASE
        WHEN task_reminders.remind_at != excluded.remind_at THEN 'pending'
        ELSE task_reminders.status
      END,
      handled_at = CASE
        WHEN task_reminders.remind_at != excluded.remind_at THEN NULL
        ELSE task_reminders.handled_at
      END,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  `, [userId, taskId, offsetMinutes, remindAt]).run();
}

async function listUserReminders(db, userId) {
  const rows = await all(db, `
    SELECT
      r.id,
      r.task_id AS taskId,
      r.offset_minutes AS offsetMinutes,
      r.remind_at AS remindAt,
      r.status,
      r.handled_at AS handledAt,
      t.title AS taskTitle,
      t.due_date AS dueDate,
      p.name AS project
    FROM task_reminders r
    JOIN tasks t ON t.id = r.task_id
    JOIN projects p ON p.id = t.project_id
    WHERE r.user_id = ?
      AND t.user_id = ?
      AND t.deleted_at IS NULL
      AND p.deleted_at IS NULL
      AND t.completed = 0
      AND t.is_skipped = 0
    ORDER BY r.remind_at ASC, r.id ASC
  `, userId, userId);

  const nowIso = new Date().toISOString();
  return rows.map((row) => ({
    id: Number(row.id),
    taskId: Number(row.taskId),
    offsetMinutes: Number(row.offsetMinutes),
    remindAt: row.remindAt,
    status: row.status,
    handledAt: row.handledAt || null,
    taskTitle: row.taskTitle,
    dueDate: row.dueDate || null,
    project: row.project,
    isOverdue: row.status === "pending" && row.remindAt < nowIso,
    isUpcoming: row.status === "pending" && row.remindAt >= nowIso,
  }));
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
  await materializeUserRecurrences(db, userId);

  const [
    projects,
    tasks,
    notes,
    areas,
    resources,
    savedSettings,
    conversations,
    reminders,
    attachments,
    initialized,
    count,
  ] = await Promise.all([
    all(db,
      "SELECT id, name, category, priority, status FROM projects WHERE user_id = ? AND deleted_at IS NULL ORDER BY id",
      userId),
    all(db, `
      SELECT tasks.id, tasks.title, projects.name AS project,
             projects.id AS projectId, tasks.completed,
             tasks.status, tasks.priority, tasks.due_date AS dueDate,
             tasks.recurrence_id AS recurrenceId,
             tasks.occurrence_date AS occurrenceDate,
             tasks.is_skipped AS isSkipped,
             rec.id AS ownedRecurrenceId,
             rec.frequency AS recurrenceFrequency,
             rec.interval_count AS recurrenceInterval,
             rec.start_date AS recurrenceStartDate,
             rec.end_date AS recurrenceEndDate,
             rec.status AS recurrenceStatus,
             rem.id AS reminderId,
             rem.offset_minutes AS reminderOffsetMinutes,
             rem.remind_at AS remindAt,
             rem.status AS reminderStatus
      FROM tasks
      JOIN projects ON projects.id = tasks.project_id
      LEFT JOIN task_recurrences rec
        ON rec.id = COALESCE(tasks.recurrence_id, (SELECT r2.id FROM task_recurrences r2 WHERE r2.template_task_id = tasks.id))
        AND rec.user_id = tasks.user_id
      LEFT JOIN task_reminders rem
        ON rem.task_id = tasks.id AND rem.user_id = tasks.user_id
      WHERE tasks.user_id = ? AND tasks.deleted_at IS NULL AND projects.user_id = ? AND projects.deleted_at IS NULL
      ORDER BY tasks.id
    `, userId, userId),
    all(db,
      "SELECT id, title, category, date, color, content FROM notes WHERE user_id = ? AND deleted_at IS NULL ORDER BY id DESC",
      userId),
    all(db,
      "SELECT id, name, description, category FROM areas WHERE user_id = ? AND deleted_at IS NULL ORDER BY id",
      userId),
    all(db,
      "SELECT id, title, url, category FROM resources WHERE user_id = ? AND deleted_at IS NULL ORDER BY id",
      userId),
    first(db,
      "SELECT profile, theme, timezone FROM user_settings WHERE user_id = ?",
      userId),
    listConversations(db, userId),
    listUserReminders(db, userId),
    all(db, `
      SELECT id, entity_type AS entityType, entity_id AS entityId,
             file_name AS fileName, content_type AS contentType,
             size_bytes AS sizeBytes, created_at AS createdAt
      FROM attachments
      WHERE user_id = ?
      ORDER BY id DESC
    `, userId),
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
    tasks: tasks.map((task) => ({
      id: Number(task.id),
      title: task.title,
      project: task.project,
      projectId: Number(task.projectId),
      completed: Boolean(task.completed),
      status: task.status || (task.completed ? "Done" : "To Do"),
      priority: task.priority || "Medium",
      dueDate: task.dueDate || null,
      recurrenceId: task.recurrenceId ? Number(task.recurrenceId) : null,
      occurrenceDate: task.occurrenceDate || null,
      isSkipped: Boolean(task.isSkipped),
      recurrence: task.ownedRecurrenceId
        ? {
            id: Number(task.ownedRecurrenceId),
            frequency: task.recurrenceFrequency,
            intervalCount: Number(task.recurrenceInterval || 1),
            startDate: task.recurrenceStartDate,
            endDate: task.recurrenceEndDate || null,
            status: task.recurrenceStatus,
          }
        : null,
      reminder: task.reminderId
        ? {
            id: Number(task.reminderId),
            offsetMinutes: Number(task.reminderOffsetMinutes),
            remindAt: task.remindAt,
            status: task.reminderStatus,
          }
        : null,
    })),
    notes,
    areas,
    resources,
    reminders,
    attachments: attachments.map((item) => ({
      id: Number(item.id),
      entityType: item.entityType,
      entityId: Number(item.entityId),
      fileName: item.fileName,
      contentType: item.contentType,
      sizeBytes: Number(item.sizeBytes),
      createdAt: item.createdAt,
    })),
    settings: savedSettings || { profile: "User", theme: "dark", timezone: "UTC" },
    conversations,
    activeConversationId,
    messages,
    needsImport: !initialized && Number(count.record_count) === 0,
  };
}

function escapeLikePattern(value) {
  return value.replace(/[\\%_]/g, "\\$&");
}

function truncateSnippet(value, maxLength = 140) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1).trimEnd()}…`;
}

const RECYCLE_BIN_TYPES = new Set(["note", "project", "task", "area", "resource"]);

async function listRecycleBin(db, userId) {
  const [projects, tasks, notes, areas, resources] = await Promise.all([
    all(db, `
      SELECT id, name AS title, category, deleted_at AS deletedAt
      FROM projects
      WHERE user_id = ? AND deleted_at IS NOT NULL
    `, userId),
    all(db, `
      SELECT tasks.id, tasks.title, projects.name AS category,
             tasks.project_id AS projectId, tasks.deleted_at AS deletedAt
      FROM tasks
      LEFT JOIN projects ON projects.id = tasks.project_id
      WHERE tasks.user_id = ? AND tasks.deleted_at IS NOT NULL
    `, userId),
    all(db, `
      SELECT id, title, category, deleted_at AS deletedAt
      FROM notes
      WHERE user_id = ? AND deleted_at IS NOT NULL
    `, userId),
    all(db, `
      SELECT id, name AS title, category, deleted_at AS deletedAt
      FROM areas
      WHERE user_id = ? AND deleted_at IS NOT NULL
    `, userId),
    all(db, `
      SELECT id, title, category, deleted_at AS deletedAt
      FROM resources
      WHERE user_id = ? AND deleted_at IS NOT NULL
    `, userId),
  ]);

  const combined = [
    ...projects.map((item) => ({ ...item, id: Number(item.id), type: "project", module: "Projects" })),
    ...tasks.map((item) => ({
      id: Number(item.id),
      title: item.title,
      category: item.category || "Task",
      projectId: Number(item.projectId),
      deletedAt: item.deletedAt,
      type: "task",
      module: "Tasks",
    })),
    ...notes.map((item) => ({ ...item, id: Number(item.id), type: "note", module: "Notes" })),
    ...areas.map((item) => ({ ...item, id: Number(item.id), type: "area", module: "Areas" })),
    ...resources.map((item) => ({ ...item, id: Number(item.id), type: "resource", module: "Resources" })),
  ];

  combined.sort((a, b) => String(b.deletedAt).localeCompare(String(a.deletedAt)));
  return combined;
}

function validateRecycleBinType(value) {
  const type = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!RECYCLE_BIN_TYPES.has(type)) {
    throw new HttpError(400, "Item type must be note, project, task, area, or resource.");
  }
  return type;
}

const RECYCLE_TABLE_MAP = {
  note: "notes",
  project: "projects",
  task: "tasks",
  area: "areas",
  resource: "resources",
};

async function restoreRecycleBinItem(db, userId, rawType, rawId) {
  const type = validateRecycleBinType(rawType);
  const id = recordId(rawId);
  const table = RECYCLE_TABLE_MAP[type];

  const existing = await first(
    db,
    `SELECT * FROM ${table} WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL`,
    id, userId,
  );
  if (!existing) {
    throw new HttpError(404, "Deleted item not found in Recycle Bin.");
  }

  if (type === "task") {
    const parentProject = await first(
      db,
      "SELECT id, name, deleted_at AS deletedAt FROM projects WHERE id = ? AND user_id = ?",
      existing.project_id, userId,
    );
    if (!parentProject || parentProject.deletedAt) {
      throw new HttpError(
        400,
        `Restore the parent project "${parentProject?.name || ""}" before restoring this task.`,
      );
    }
    await statement(
      db,
      "UPDATE tasks SET deleted_at = NULL WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL",
      [id, userId],
    ).run();
    return { restored: true, type, id };
  }

  if (type === "project") {
    await db.batch([
      statement(
        db,
        "UPDATE projects SET deleted_at = NULL WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL",
        [id, userId],
      ),
      statement(
        db,
        "UPDATE tasks SET deleted_at = NULL WHERE project_id = ? AND user_id = ? AND deleted_at = ?",
        [id, userId, existing.deleted_at],
      ),
    ]);
    return { restored: true, type, id };
  }

  await statement(
    db,
    `UPDATE ${table} SET deleted_at = NULL WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL`,
    [id, userId],
  ).run();
  return { restored: true, type, id };
}

async function permanentlyDeleteRecycleBinItem(db, userId, rawType, rawId) {
  const type = validateRecycleBinType(rawType);
  const id = recordId(rawId);
  const table = RECYCLE_TABLE_MAP[type];

  const result = await statement(
    db,
    `DELETE FROM ${table} WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL`,
    [id, userId],
  ).run();

  if (Number(result.meta.changes) === 0) {
    throw new HttpError(404, "Deleted item not found in Recycle Bin.");
  }
}

const ATTACHMENT_TABLE_MAP = {
  note: "notes",
  project: "projects",
  task: "tasks",
};

function requireAttachmentBucket(env) {
  if (!env?.ATTACHMENTS) {
    throw new HttpError(
      503,
      "File storage (R2 ATTACHMENTS binding) is not configured.",
    );
  }
  return env.ATTACHMENTS;
}

async function verifyAttachmentEntityOwnership(db, userId, rawType, rawId) {
  const entityType = typeof rawType === "string" ? rawType.trim().toLowerCase() : "";
  if (!ATTACHMENT_ENTITY_TYPES.has(entityType)) {
    throw new HttpError(400, "Attachments are only supported for notes, projects, and tasks.");
  }
  const entityId = recordId(rawId);
  const table = ATTACHMENT_TABLE_MAP[entityType];
  const row = await first(
    db,
    `SELECT id FROM ${table} WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
    entityId, userId,
  );
  if (!row) {
    throw new HttpError(404, "Target item not found.");
  }
  return { entityType, entityId };
}

async function uploadAttachment(request, db, env, userId) {
  const bucket = requireAttachmentBucket(env);
  const maxBytes = resolveMaxAttachmentBytes(env);

  let formData;
  try {
    formData = await request.formData();
  } catch {
    throw new HttpError(400, "Attachment upload must use multipart/form-data.");
  }

  const { entityType, entityId } = await verifyAttachmentEntityOwnership(
    db,
    userId,
    formData.get("entityType"),
    formData.get("entityId"),
  );

  const file = formData.get("file");
  if (!file || typeof file.arrayBuffer !== "function") {
    throw new HttpError(400, "Select a file to upload.");
  }

  const contentType = String(file.type || "").split(";")[0].trim().toLowerCase();
  if (!ALLOWED_ATTACHMENT_TYPES[contentType]) {
    throw new HttpError(400, "Only PDF, PNG, JPEG, WEBP, and GIF files are supported.");
  }

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (bytes.byteLength === 0) {
    throw new HttpError(400, "Uploaded file cannot be empty.");
  }
  if (bytes.byteLength > maxBytes) {
    throw new HttpError(
      413,
      `File exceeds maximum allowed size of ${Math.round(maxBytes / (1024 * 1024))} MB.`,
    );
  }
  if (!matchesMagicBytes(bytes, contentType)) {
    throw new HttpError(400, "File content does not match the declared file type.");
  }

  const fileName = sanitizeFileName(file.name);
  const storageKey = buildStorageKey(userId, entityType, entityId, contentType);

  await bucket.put(storageKey, bytes, {
    httpMetadata: { contentType },
  });

  try {
    const result = await statement(db, `
      INSERT INTO attachments (user_id, entity_type, entity_id, file_name, content_type, size_bytes, storage_key)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `, [userId, entityType, entityId, fileName, contentType, bytes.byteLength, storageKey]).run();

    const saved = await first(db, `
      SELECT id, entity_type AS entityType, entity_id AS entityId,
             file_name AS fileName, content_type AS contentType,
             size_bytes AS sizeBytes, created_at AS createdAt
      FROM attachments
      WHERE id = ? AND user_id = ?
    `, Number(result.meta.last_row_id), userId);

    return {
      ...saved,
      id: Number(saved.id),
      entityId: Number(saved.entityId),
      sizeBytes: Number(saved.sizeBytes),
    };
  } catch (error) {
    await bucket.delete(storageKey).catch(() => {});
    throw error;
  }
}

async function listAttachments(db, userId, searchParams) {
  const rawType = searchParams.get("entityType");
  const rawId = searchParams.get("entityId");
  if (rawType || rawId) {
    const { entityType, entityId } = await verifyAttachmentEntityOwnership(
      db,
      userId,
      rawType,
      rawId,
    );
    const rows = await all(db, `
      SELECT id, entity_type AS entityType, entity_id AS entityId,
             file_name AS fileName, content_type AS contentType,
             size_bytes AS sizeBytes, created_at AS createdAt
      FROM attachments
      WHERE user_id = ? AND entity_type = ? AND entity_id = ?
      ORDER BY id DESC
    `, userId, entityType, entityId);
    return rows.map((row) => ({
      ...row,
      id: Number(row.id),
      entityId: Number(row.entityId),
      sizeBytes: Number(row.sizeBytes),
    }));
  }

  const rows = await all(db, `
    SELECT id, entity_type AS entityType, entity_id AS entityId,
           file_name AS fileName, content_type AS contentType,
           size_bytes AS sizeBytes, created_at AS createdAt
    FROM attachments
    WHERE user_id = ?
    ORDER BY id DESC
  `, userId);
  return rows.map((row) => ({
    ...row,
    id: Number(row.id),
    entityId: Number(row.entityId),
    sizeBytes: Number(row.sizeBytes),
  }));
}

async function serveAttachmentContent(request, db, env, userId, rawId) {
  const bucket = requireAttachmentBucket(env);
  const id = recordId(rawId);

  const row = await first(db, `
    SELECT id, file_name AS fileName, content_type AS contentType, storage_key AS storageKey
    FROM attachments
    WHERE id = ? AND user_id = ?
  `, id, userId);

  if (!row) {
    throw new HttpError(404, "Attachment not found.");
  }

  const object = await bucket.get(row.storageKey);
  if (!object) {
    throw new HttpError(404, "Attachment file is missing from storage.");
  }

  const url = new URL(request.url);
  const disposition = url.searchParams.get("disposition") === "attachment"
    ? "attachment"
    : "inline";
  const safeName = sanitizeFileName(row.fileName).replace(/"/g, "'");

  const headers = new Headers();
  headers.set("Content-Type", row.contentType);
  headers.set("Content-Disposition", `${disposition}; filename="${safeName}"`);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Cache-Control", "private, no-store");

  return new Response(object.body, { status: 200, headers });
}

async function deleteAttachment(db, env, userId, rawId) {
  const bucket = requireAttachmentBucket(env);
  const id = recordId(rawId);

  const row = await first(db, `
    SELECT id, storage_key AS storageKey
    FROM attachments
    WHERE id = ? AND user_id = ?
  `, id, userId);
  if (!row) {
    throw new HttpError(404, "Attachment not found.");
  }

  await bucket.delete(row.storageKey);
  await statement(
    db,
    "DELETE FROM attachments WHERE id = ? AND user_id = ?",
    [id, userId],
  ).run();
}

async function emptyRecycleBin(db, userId) {
  await db.batch([
    statement(db, "DELETE FROM tasks WHERE user_id = ? AND deleted_at IS NOT NULL", [userId]),
    statement(db, "DELETE FROM projects WHERE user_id = ? AND deleted_at IS NOT NULL", [userId]),
    statement(db, "DELETE FROM notes WHERE user_id = ? AND deleted_at IS NOT NULL", [userId]),
    statement(db, "DELETE FROM areas WHERE user_id = ? AND deleted_at IS NOT NULL", [userId]),
    statement(db, "DELETE FROM resources WHERE user_id = ? AND deleted_at IS NOT NULL", [userId]),
  ]);
}

async function searchWorkspace(db, userId, rawQuery) {
  if (rawQuery === null || rawQuery === undefined) {
    return {
      query: "",
      results: { notes: [], projects: [], tasks: [], areas: [], resources: [] },
      totalCount: 0,
    };
  }
  if (typeof rawQuery !== "string") {
    throw new HttpError(400, "Search query must be a string.");
  }

  const query = rawQuery.trim();
  if (!query) {
    return {
      query: "",
      results: { notes: [], projects: [], tasks: [], areas: [], resources: [] },
      totalCount: 0,
    };
  }
  if (query.length > MAX_SEARCH_QUERY_LENGTH) {
    throw new HttpError(400, `Search query must be at most ${MAX_SEARCH_QUERY_LENGTH} characters.`);
  }

  const pattern = `%${escapeLikePattern(query.toLowerCase())}%`;

  const [notes, projects, tasks, areas, resources] = await Promise.all([
    all(db, `
      SELECT id, title, category, date, color, content
      FROM notes
      WHERE user_id = ? AND deleted_at IS NULL
        AND (
          LOWER(title) LIKE ? ESCAPE '\\'
          OR LOWER(content) LIKE ? ESCAPE '\\'
          OR LOWER(category) LIKE ? ESCAPE '\\'
        )
      ORDER BY CASE WHEN LOWER(title) LIKE ? ESCAPE '\\' THEN 0 ELSE 1 END, id DESC
      LIMIT ?
    `, userId, pattern, pattern, pattern, pattern, SEARCH_CATEGORY_LIMIT),
    all(db, `
      SELECT id, name, category, priority, status
      FROM projects
      WHERE user_id = ? AND deleted_at IS NULL
        AND (
          LOWER(name) LIKE ? ESCAPE '\\'
          OR LOWER(category) LIKE ? ESCAPE '\\'
          OR LOWER(priority) LIKE ? ESCAPE '\\'
          OR LOWER(status) LIKE ? ESCAPE '\\'
        )
      ORDER BY CASE WHEN LOWER(name) LIKE ? ESCAPE '\\' THEN 0 ELSE 1 END, id DESC
      LIMIT ?
    `, userId, pattern, pattern, pattern, pattern, pattern, SEARCH_CATEGORY_LIMIT),
    all(db, `
      SELECT tasks.id, tasks.title, projects.name AS project,
             projects.id AS projectId, tasks.completed,
             tasks.status, tasks.priority, tasks.due_date AS dueDate
      FROM tasks
      JOIN projects ON projects.id = tasks.project_id
      WHERE tasks.user_id = ? AND tasks.deleted_at IS NULL AND projects.user_id = ? AND projects.deleted_at IS NULL
        AND (
          LOWER(tasks.title) LIKE ? ESCAPE '\\'
          OR LOWER(projects.name) LIKE ? ESCAPE '\\'
        )
      ORDER BY CASE WHEN LOWER(tasks.title) LIKE ? ESCAPE '\\' THEN 0 ELSE 1 END, tasks.id DESC
      LIMIT ?
    `, userId, userId, pattern, pattern, pattern, SEARCH_CATEGORY_LIMIT),
    all(db, `
      SELECT id, name, description, category
      FROM areas
      WHERE user_id = ? AND deleted_at IS NULL
        AND (
          LOWER(name) LIKE ? ESCAPE '\\'
          OR LOWER(description) LIKE ? ESCAPE '\\'
          OR LOWER(category) LIKE ? ESCAPE '\\'
        )
      ORDER BY CASE WHEN LOWER(name) LIKE ? ESCAPE '\\' THEN 0 ELSE 1 END, id DESC
      LIMIT ?
    `, userId, pattern, pattern, pattern, pattern, SEARCH_CATEGORY_LIMIT),
    all(db, `
      SELECT id, title, url, category
      FROM resources
      WHERE user_id = ? AND deleted_at IS NULL
        AND (
          LOWER(title) LIKE ? ESCAPE '\\'
          OR LOWER(url) LIKE ? ESCAPE '\\'
          OR LOWER(category) LIKE ? ESCAPE '\\'
        )
      ORDER BY CASE WHEN LOWER(title) LIKE ? ESCAPE '\\' THEN 0 ELSE 1 END, id DESC
      LIMIT ?
    `, userId, pattern, pattern, pattern, pattern, SEARCH_CATEGORY_LIMIT),
  ]);

  const formattedNotes = notes.map((note) => ({
    id: Number(note.id),
    title: note.title,
    category: note.category,
    date: note.date,
    color: note.color,
    snippet: truncateSnippet(note.content),
  }));
  const formattedProjects = projects.map((project) => ({
    id: Number(project.id),
    name: project.name,
    category: project.category,
    priority: project.priority,
    status: project.status,
  }));
  const formattedTasks = tasks.map((task) => ({
    id: Number(task.id),
    title: task.title,
    project: task.project,
    projectId: Number(task.projectId),
    completed: Boolean(task.completed),
    status: task.status || (task.completed ? "Done" : "To Do"),
    priority: task.priority || "Medium",
    dueDate: task.dueDate || null,
  }));
  const formattedAreas = areas.map((area) => ({
    id: Number(area.id),
    name: area.name,
    description: truncateSnippet(area.description),
    category: area.category,
  }));
  const formattedResources = resources.map((resource) => ({
    id: Number(resource.id),
    title: resource.title,
    url: resource.url,
    category: resource.category,
  }));

  return {
    query,
    results: {
      notes: formattedNotes,
      projects: formattedProjects,
      tasks: formattedTasks,
      areas: formattedAreas,
      resources: formattedResources,
    },
    totalCount:
      formattedNotes.length +
      formattedProjects.length +
      formattedTasks.length +
      formattedAreas.length +
      formattedResources.length,
  };
}

function shiftIsoDate(isoDate, deltaDays) {
  const [year, month, day] = isoDate.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return shifted.toISOString().slice(0, 10);
}

function enumerateIsoDays(startIso, endIso, maxDays = 31) {
  const days = [];
  let cursor = startIso;
  while (cursor <= endIso && days.length < maxDays) {
    days.push(cursor);
    cursor = shiftIsoDate(cursor, 1);
  }
  return days;
}

async function getAnalytics(db, userId, searchParams) {
  const today = optionalDueDate(searchParams.get("today")) || new Date().toISOString().slice(0, 10);
  const fromDate = optionalDueDate(searchParams.get("from"));
  const toDate = optionalDueDate(searchParams.get("to"));
  const rawPeriod = searchParams.get("period");
  const period = rawPeriod === null || rawPeriod === "" ? "weekly" : rawPeriod.trim().toLowerCase();

  if (!["weekly", "monthly"].includes(period)) {
    throw new HttpError(400, "Period must be weekly or monthly.");
  }
  if (fromDate && toDate && fromDate > toDate) {
    throw new HttpError(400, "Start date must be on or before end date.");
  }

  const taskDateClauses = [];
  const taskDateParams = [];
  if (fromDate) {
    taskDateClauses.push("substr(tasks.created_at, 1, 10) >= ?");
    taskDateParams.push(fromDate);
  }
  if (toDate) {
    taskDateClauses.push("substr(tasks.created_at, 1, 10) <= ?");
    taskDateParams.push(toDate);
  }
  const taskDateWhere = taskDateClauses.length ? ` AND ${taskDateClauses.join(" AND ")}` : "";

  const weekStart = shiftIsoDate(today, -6);
  const monthStart = shiftIsoDate(today, -29);

  const [summaryRow, periodRow, projectRows, createdRows, completedRows] = await Promise.all([
    first(db, `
      SELECT
        COUNT(*) AS totalTasks,
        COALESCE(SUM(CASE WHEN tasks.completed = 1 THEN 1 ELSE 0 END), 0) AS completedTasks,
        COALESCE(SUM(CASE WHEN tasks.completed = 0 THEN 1 ELSE 0 END), 0) AS pendingTasks,
        COALESCE(SUM(CASE WHEN tasks.completed = 0 AND tasks.due_date IS NOT NULL AND tasks.due_date < ? THEN 1 ELSE 0 END), 0) AS overdueTasks
      FROM tasks
      WHERE tasks.user_id = ? AND tasks.deleted_at IS NULL${taskDateWhere}
    `, today, userId, ...taskDateParams),
    first(db, `
      SELECT
        COALESCE(SUM(CASE WHEN substr(created_at, 1, 10) >= ? AND substr(created_at, 1, 10) <= ? THEN 1 ELSE 0 END), 0) AS weeklyCreated,
        COALESCE(SUM(CASE WHEN completed = 1 AND substr(updated_at, 1, 10) >= ? AND substr(updated_at, 1, 10) <= ? THEN 1 ELSE 0 END), 0) AS weeklyCompleted,
        COALESCE(SUM(CASE WHEN substr(created_at, 1, 10) >= ? AND substr(created_at, 1, 10) <= ? THEN 1 ELSE 0 END), 0) AS monthlyCreated,
        COALESCE(SUM(CASE WHEN completed = 1 AND substr(updated_at, 1, 10) >= ? AND substr(updated_at, 1, 10) <= ? THEN 1 ELSE 0 END), 0) AS monthlyCompleted
      FROM tasks
      WHERE user_id = ? AND deleted_at IS NULL
    `, weekStart, today, weekStart, today, monthStart, today, monthStart, today, userId),
    all(db, `
      SELECT
        projects.id,
        projects.name,
        projects.category,
        projects.priority,
        COUNT(tasks.id) AS totalTasks,
        COALESCE(SUM(CASE WHEN tasks.completed = 1 THEN 1 ELSE 0 END), 0) AS completedTasks,
        COALESCE(SUM(CASE WHEN tasks.completed = 0 THEN 1 ELSE 0 END), 0) AS pendingTasks,
        COALESCE(SUM(CASE WHEN tasks.completed = 0 AND tasks.due_date IS NOT NULL AND tasks.due_date < ? THEN 1 ELSE 0 END), 0) AS overdueTasks
      FROM projects
      LEFT JOIN tasks
        ON tasks.project_id = projects.id
        AND tasks.user_id = projects.user_id
        AND tasks.deleted_at IS NULL${taskDateWhere}
      WHERE projects.user_id = ? AND projects.deleted_at IS NULL
      GROUP BY projects.id
      ORDER BY projects.id ASC
    `, today, ...taskDateParams, userId),
    all(db, `
      SELECT substr(tasks.created_at, 1, 10) AS day, COUNT(*) AS count
      FROM tasks
      WHERE tasks.user_id = ? AND tasks.deleted_at IS NULL${taskDateWhere}
      GROUP BY day
      ORDER BY day ASC
    `, userId, ...taskDateParams),
    all(db, `
      SELECT substr(tasks.updated_at, 1, 10) AS day, COUNT(*) AS count
      FROM tasks
      WHERE tasks.user_id = ? AND tasks.deleted_at IS NULL AND tasks.completed = 1${taskDateWhere}
      GROUP BY day
      ORDER BY day ASC
    `, userId, ...taskDateParams),
  ]);

  const totalTasks = Number(summaryRow?.totalTasks || 0);
  const completedTasks = Number(summaryRow?.completedTasks || 0);
  const pendingTasks = Number(summaryRow?.pendingTasks || 0);
  const overdueTasks = Number(summaryRow?.overdueTasks || 0);
  const completionRate = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

  const projectProgress = projectRows.map((row) => {
    const total = Number(row.totalTasks || 0);
    const completed = Number(row.completedTasks || 0);
    return {
      id: Number(row.id),
      name: row.name,
      category: row.category,
      priority: row.priority,
      totalTasks: total,
      completedTasks: completed,
      pendingTasks: Number(row.pendingTasks || 0),
      overdueTasks: Number(row.overdueTasks || 0),
      progressPercent: total > 0 ? Math.round((completed / total) * 100) : 0,
    };
  });

  const createdMap = new Map(createdRows.map((row) => [row.day, Number(row.count || 0)]));
  const completedMap = new Map(completedRows.map((row) => [row.day, Number(row.count || 0)]));

  const windowEnd = toDate || today;
  const defaultSpan = period === "monthly" ? 29 : 6;
  const windowStart = fromDate && fromDate > shiftIsoDate(windowEnd, -30)
    ? fromDate
    : shiftIsoDate(windowEnd, -defaultSpan);

  const trends = enumerateIsoDays(windowStart, windowEnd, 31).map((day) => ({
    date: day,
    created: createdMap.get(day) || 0,
    completed: completedMap.get(day) || 0,
  }));

  return {
    filters: {
      from: fromDate,
      to: toDate,
      period,
      today,
    },
    summary: {
      totalTasks,
      completedTasks,
      pendingTasks,
      overdueTasks,
      completionRate,
    },
    periodSummaries: {
      weekly: {
        startDate: weekStart,
        endDate: today,
        created: Number(periodRow?.weeklyCreated || 0),
        completed: Number(periodRow?.weeklyCompleted || 0),
      },
      monthly: {
        startDate: monthStart,
        endDate: today,
        created: Number(periodRow?.monthlyCreated || 0),
        completed: Number(periodRow?.monthlyCompleted || 0),
      },
    },
    projectProgress,
    trends,
  };
}

async function saveSettings(db, input, userId) {
  const current = await first(
    db,
    "SELECT profile, theme, timezone FROM user_settings WHERE user_id = ?",
    userId,
  ) || { profile: "User", theme: "dark", timezone: "UTC" };

  const profile = input.profile === undefined
    ? current.profile
    : requiredText(input.profile, "Profile name", { min: 1, max: 120 });
  const theme = input.theme === undefined
    ? current.theme
    : requiredText(input.theme, "Theme", { max: 10 });
  const timezone = input.timezone === undefined
    ? (current.timezone || "UTC")
    : requiredText(input.timezone, "Timezone", { min: 1, max: 80 });

  if (!["dark", "light"].includes(theme)) {
    throw new HttpError(400, "Theme must be either dark or light.");
  }
  if (!isValidTimeZone(timezone)) {
    throw new HttpError(400, "Select a valid IANA timezone.");
  }

  await db.batch([
    statement(db, `
      INSERT INTO user_settings (user_id, profile, theme, timezone)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        profile = excluded.profile,
        theme = excluded.theme,
        timezone = excluded.timezone,
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    `, [userId, profile, theme, timezone]),
    metaStatement(db, userId, "initial_import_complete"),
  ]);

  if (timezone !== current.timezone) {
    const pendingReminders = await all(db, `
      SELECT r.id, r.offset_minutes AS offsetMinutes, t.due_date AS dueDate
      FROM task_reminders r
      JOIN tasks t ON t.id = r.task_id
      WHERE r.user_id = ? AND r.status = 'pending' AND t.due_date IS NOT NULL
    `, userId);

    if (pendingReminders.length > 0) {
      await db.batch(
        pendingReminders.map((rem) =>
          statement(db, `
            UPDATE task_reminders
            SET remind_at = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
            WHERE id = ? AND user_id = ?
          `, [computeRemindAtIso(rem.dueDate, Number(rem.offsetMinutes), timezone), rem.id, userId]),
        ),
      );
    }
  }

  return { profile, theme, timezone };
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
      ["id", "title", "project_id", "completed", "status", "priority", "due_date"],
      [id, task.title, task.projectId, task.completed, task.status, task.priority, task.dueDate],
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
    FROM projects WHERE id = ? AND user_id = ? AND deleted_at IS NULL
  `, id, userId);
}

async function taskById(db, id, userId) {
  const task = await first(db, `
    SELECT tasks.id, tasks.title, projects.name AS project,
           projects.id AS projectId, tasks.completed,
           tasks.status, tasks.priority, tasks.due_date AS dueDate,
           tasks.recurrence_id AS recurrenceId,
           tasks.occurrence_date AS occurrenceDate,
           tasks.is_skipped AS isSkipped,
           rec.id AS ownedRecurrenceId,
           rec.frequency AS recurrenceFrequency,
           rec.interval_count AS recurrenceInterval,
           rec.start_date AS recurrenceStartDate,
           rec.end_date AS recurrenceEndDate,
           rec.status AS recurrenceStatus,
           rem.id AS reminderId,
           rem.offset_minutes AS reminderOffsetMinutes,
           rem.remind_at AS remindAt,
           rem.status AS reminderStatus
    FROM tasks
    JOIN projects ON projects.id = tasks.project_id
    LEFT JOIN task_recurrences rec
      ON rec.id = COALESCE(tasks.recurrence_id, (SELECT r2.id FROM task_recurrences r2 WHERE r2.template_task_id = tasks.id))
      AND rec.user_id = tasks.user_id
    LEFT JOIN task_reminders rem
      ON rem.task_id = tasks.id AND rem.user_id = tasks.user_id
    WHERE tasks.id = ? AND tasks.user_id = ? AND tasks.deleted_at IS NULL AND projects.user_id = ? AND projects.deleted_at IS NULL
  `, id, userId, userId);
  return task
    ? {
        id: Number(task.id),
        title: task.title,
        project: task.project,
        projectId: Number(task.projectId),
        completed: Boolean(task.completed),
        status: task.status || (task.completed ? "Done" : "To Do"),
        priority: task.priority || "Medium",
        dueDate: task.dueDate || null,
        recurrenceId: task.recurrenceId ? Number(task.recurrenceId) : null,
        occurrenceDate: task.occurrenceDate || null,
        isSkipped: Boolean(task.isSkipped),
        recurrence: task.ownedRecurrenceId
          ? {
              id: Number(task.ownedRecurrenceId),
              frequency: task.recurrenceFrequency,
              intervalCount: Number(task.recurrenceInterval || 1),
              startDate: task.recurrenceStartDate,
              endDate: task.recurrenceEndDate || null,
              status: task.recurrenceStatus,
            }
          : null,
        reminder: task.reminderId
          ? {
              id: Number(task.reminderId),
              offsetMinutes: Number(task.reminderOffsetMinutes),
              remindAt: task.remindAt,
              status: task.reminderStatus,
            }
          : null,
      }
    : undefined;
}

async function upsertTaskRecurrence(db, userId, taskId, recurrenceInput, fallbackStartDate) {
  const rec = validateRecurrenceInput(recurrenceInput, fallbackStartDate);
  const existing = await first(
    db,
    "SELECT id FROM task_recurrences WHERE template_task_id = ? AND user_id = ?",
    taskId, userId,
  );

  let recurrenceId;
  if (existing) {
    recurrenceId = Number(existing.id);
    await statement(db, `
      UPDATE task_recurrences
      SET frequency = ?, interval_count = ?, start_date = ?, end_date = ?, status = ?,
          updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ? AND user_id = ?
    `, [rec.frequency, rec.intervalCount, rec.startDate, rec.endDate, rec.status, recurrenceId, userId]).run();
  } else {
    const inserted = await statement(db, `
      INSERT INTO task_recurrences (user_id, template_task_id, frequency, interval_count, start_date, end_date, status)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `, [userId, taskId, rec.frequency, rec.intervalCount, rec.startDate, rec.endDate, rec.status]).run();
    recurrenceId = Number(inserted.meta.last_row_id);
  }

  // Link the template task to its first occurrence_date if not already linked.
  await statement(db, `
    UPDATE tasks
    SET recurrence_id = COALESCE(recurrence_id, ?),
        occurrence_date = COALESCE(occurrence_date, ?),
        due_date = COALESCE(due_date, ?)
    WHERE id = ? AND user_id = ?
  `, [recurrenceId, rec.startDate, rec.startDate, taskId, userId]).run();

  if (rec.status === "active") {
    await materializeUserRecurrences(db, userId);
  }

  return recurrenceId;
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

  if (path === "/api/search") {
    if (method !== "GET") return methodNotAllowed(["GET"]);
    return jsonResponse(await searchWorkspace(db, userId, url.searchParams.get("q")));
  }

  if (path === "/api/analytics") {
    if (method !== "GET") return methodNotAllowed(["GET"]);
    return jsonResponse(await getAnalytics(db, userId, url.searchParams));
  }

  if (path === "/api/projects/plan") {
    if (method !== "POST") return methodNotAllowed(["POST"]);
    const body = (await readBody(request)) || {};
    const idea = requiredText(body.idea, "Project idea", { min: 5, max: 2000 });
    const projectName = optionalText(body.projectName, "Project name", 120);
    const description = optionalText(body.description, "Description", 1000);
    const duration = optionalText(body.duration, "Expected duration", 120);
    const preferredPriority = optionalText(body.preferredPriority, "Preferred priority", 20);
    const constraints = optionalText(body.constraints, "Constraints", 500);
    const today = optionalDueDate(body.today) || new Date().toISOString().slice(0, 10);
    const hasTimeframeInfo = Boolean(duration || constraints);

    const generatePlan = options.generateProjectPlan ||
      createGeminiProjectPlanner(env, options.fetchImpl);

    try {
      const rawPlan = await generatePlan({
        idea,
        projectName,
        description,
        duration,
        preferredPriority,
        constraints,
        today,
      });
      const plan = parseProjectPlanResponse(rawPlan, { hasTimeframeInfo });
      return jsonResponse({ plan, hasTimeframeInfo });
    } catch (error) {
      const status = [429, 503, 504].includes(error?.status) ? error.status : 503;
      const publicMessage = error?.isQAssistError || error?.status === 503
        ? error.message
        : "AI Project Planner is temporarily unavailable. Please try again shortly.";
      return jsonResponse({ error: publicMessage }, status);
    }
  }

  if (path === "/api/projects/plan/commit") {
    if (method !== "POST") return methodNotAllowed(["POST"]);
    const body = (await readBody(request)) || {};
    const project = validateProject({
      name: body.projectName ?? body.name,
      category: body.category || "Work",
      priority: body.priority || "Medium",
    });

    const rawTasks = requireArray(body.tasks, "Tasks");
    if (rawTasks.length === 0 || rawTasks.length > 40) {
      throw new HttpError(400, "Select between 1 and 40 tasks to save with the project.");
    }

    const existingDuplicate = await first(
      db,
      "SELECT id FROM projects WHERE user_id = ? AND deleted_at IS NULL AND LOWER(name) = LOWER(?)",
      userId,
      project.name,
    );
    if (existingDuplicate) {
      throw new HttpError(409, "A project with this name already exists.");
    }

    const seenTitles = new Set();
    const validatedTasks = [];
    for (const item of rawTasks) {
      const title = requiredText(item?.title, "Task title", { min: 2, max: 240 });
      const titleKey = title.toLowerCase();
      if (seenTitles.has(titleKey)) continue;
      seenTitles.add(titleKey);

      validatedTasks.push({
        title,
        priority: validateTaskPriority(item?.priority),
        dueDate: optionalDueDate(item?.dueDate),
      });
    }

    if (validatedTasks.length === 0) {
      throw new HttpError(400, "Select at least one valid task to save.");
    }

    const newProjectId = await nextId(db, "projects");
    const statements = [
      statement(db, `
        INSERT INTO projects (id, name, category, priority, status, user_id)
        VALUES (?, ?, ?, ?, 'Not Started', ?)
      `, [newProjectId, project.name, project.category, project.priority, userId]),
      ...validatedTasks.map((t) =>
        statement(db, `
          INSERT INTO tasks (title, project_id, completed, status, priority, due_date, user_id)
          VALUES (?, ?, 0, 'To Do', ?, ?, ?)
        `, [t.title, newProjectId, t.priority, t.dueDate, userId]),
      ),
      metaStatement(db, userId, "initial_import_complete"),
    ];

    await db.batch(statements);

    const savedProject = await projectById(db, newProjectId, userId);
    const savedTasks = await all(db, `
      SELECT tasks.id, tasks.title, projects.name AS project,
             projects.id AS projectId, tasks.completed,
             tasks.status, tasks.priority, tasks.due_date AS dueDate
      FROM tasks
      JOIN projects ON projects.id = tasks.project_id
      WHERE tasks.project_id = ? AND tasks.user_id = ? AND tasks.deleted_at IS NULL
      ORDER BY tasks.id ASC
    `, newProjectId, userId);

    return jsonResponse(
      {
        project: savedProject,
        tasks: savedTasks.map((t) => ({
          ...t,
          completed: Boolean(t.completed),
          dueDate: t.dueDate || null,
        })),
      },
      201,
    );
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
      const deletedAt = new Date().toISOString();
      const results = await db.batch([
        statement(db,
          "UPDATE projects SET deleted_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL",
          [deletedAt, id, userId]),
        statement(db,
          "UPDATE tasks SET deleted_at = ? WHERE project_id = ? AND user_id = ? AND deleted_at IS NULL",
          [deletedAt, id, userId]),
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
      const fromDate = optionalDueDate(url.searchParams.get("from"));
      const toDate = optionalDueDate(url.searchParams.get("to"));
      const allTasks = (await getWorkspace(db, userId)).tasks;
      if (!fromDate && !toDate) {
        return jsonResponse(allTasks);
      }
      return jsonResponse(allTasks.filter((task) => {
        if (!task.dueDate) return false;
        if (fromDate && task.dueDate < fromDate) return false;
        if (toDate && task.dueDate > toDate) return false;
        return true;
      }));
    }
    if (method === "POST") {
      const input = (await readBody(request)) || {};
      const projects = await all(db,
        "SELECT id, name FROM projects WHERE user_id = ? AND deleted_at IS NULL ORDER BY id",
        userId);
      const task = validateTask(input, projects);
      const hasReminder = input.reminderOffsetMinutes !== undefined && input.reminderOffsetMinutes !== null;
      const reminderOffset = validateReminderOffset(input.reminderOffsetMinutes);
      const recurrenceConfig = input.recurrence !== undefined && input.recurrence !== null
        ? validateRecurrenceInput(input.recurrence, task.dueDate)
        : null;
      const effectiveDueDate = task.dueDate || recurrenceConfig?.startDate || null;
      if (hasReminder && !effectiveDueDate) {
        throw new HttpError(400, "A due date is required to set a task reminder.");
      }

      const results = await db.batch([
        statement(db, `
          INSERT INTO tasks (title, project_id, completed, status, priority, due_date, is_skipped, user_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `, [task.title, task.projectId, task.completed, task.status, task.priority, effectiveDueDate, task.isSkipped, userId]),
        metaStatement(db, userId, "initial_import_complete"),
      ]);
      const createdId = Number(results[0].meta.last_row_id);

      if (recurrenceConfig) {
        await upsertTaskRecurrence(db, userId, createdId, recurrenceConfig, effectiveDueDate);
      }
      if (reminderOffset !== null && effectiveDueDate) {
        const timeZone = await getUserTimeZone(db, userId);
        await syncTaskReminder(db, userId, createdId, effectiveDueDate, reminderOffset, timeZone);
      }

      return jsonResponse(await taskById(db, createdId, userId), 201);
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
        "SELECT id, name FROM projects WHERE user_id = ? AND deleted_at IS NULL ORDER BY id",
        userId);
      const task = validateTask({
        title: input.title ?? current.title,
        projectId: input.projectId ?? current.projectId,
        completed: input.completed,
        status: input.status,
        priority: input.priority,
        dueDate: input.dueDate === undefined ? current.dueDate : input.dueDate,
        isSkipped: input.isSkipped,
      }, projects, current);

      const reminderOffsetProvided = input.reminderOffsetMinutes !== undefined;
      const reminderOffset = reminderOffsetProvided
        ? validateReminderOffset(input.reminderOffsetMinutes)
        : (current.reminder ? current.reminder.offsetMinutes : null);
      if (reminderOffsetProvided && reminderOffset !== null && !task.dueDate) {
        throw new HttpError(400, "A due date is required to set a task reminder.");
      }

      const results = await db.batch([
        statement(db, `
          UPDATE tasks
          SET title = ?, project_id = ?, completed = ?, status = ?, priority = ?, due_date = ?, is_skipped = ?,
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          WHERE id = ? AND user_id = ?
        `, [task.title, task.projectId, task.completed, task.status, task.priority, task.dueDate, task.isSkipped, id, userId]),
        metaStatement(db, userId, "initial_import_complete"),
      ]);
      if (Number(results[0].meta.changes) === 0) {
        throw new HttpError(404, "Task not found.");
      }

      if (input.recurrence === null) {
        await statement(db, `
          UPDATE task_recurrences
          SET status = 'stopped', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          WHERE template_task_id = ? AND user_id = ?
        `, [id, userId]).run();
      } else if (input.recurrence !== undefined) {
        await upsertTaskRecurrence(db, userId, id, input.recurrence, task.dueDate);
      }

      if (reminderOffsetProvided || input.dueDate !== undefined) {
        const timeZone = await getUserTimeZone(db, userId);
        await syncTaskReminder(db, userId, id, task.dueDate, reminderOffset, timeZone);
      }

      return jsonResponse(await taskById(db, id, userId));
    }
    if (method === "DELETE") {
      const id = recordId(match[1]);
      const deletedAt = new Date().toISOString();
      const results = await db.batch([
        statement(db,
          "UPDATE tasks SET deleted_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL",
          [deletedAt, id, userId]),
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

  match = path.match(/^\/api\/notes\/([^/]+)\/summarize$/);
  if (match) {
    if (method !== "POST") return methodNotAllowed(["POST"]);
    const id = recordId(match[1]);
    const note = await first(
      db,
      "SELECT id, title, category, date, content FROM notes WHERE id = ? AND user_id = ? AND deleted_at IS NULL",
      id, userId,
    );
    if (!note) throw new HttpError(404, "Note not found.");

    const rawContent = String(note.content || "").trim();
    if (!rawContent) {
      throw new HttpError(400, "Add content to this note before generating a summary.");
    }

    const truncated = rawContent.length > MAX_SUMMARIZE_NOTE_CHARS;
    const boundedContent = truncated
      ? rawContent.slice(0, MAX_SUMMARIZE_NOTE_CHARS)
      : rawContent;

    const summarizeNote = options.generateNoteSummary ||
      createGeminiNoteSummarizer(env, options.fetchImpl);

    try {
      const rawSummary = await summarizeNote({
        title: note.title,
        category: note.category,
        date: note.date,
        content: boundedContent,
        truncated,
      });
      const summary = parseNoteSummaryResponse(rawSummary);
      return jsonResponse({
        noteId: Number(note.id),
        noteTitle: note.title,
        truncated,
        ...summary,
      });
    } catch (error) {
      const status = [429, 503, 504].includes(error?.status) ? error.status : 503;
      const publicMessage = error?.isQAssistError || error?.status === 503
        ? error.message
        : "AI Summarizer is temporarily unavailable. Please try again shortly.";
      return jsonResponse({ error: publicMessage }, status);
    }
  }

  match = path.match(/^\/api\/notes\/([^/]+)$/);
  if (match) {
    if (method === "PUT") {
      const id = recordId(match[1]);
      const current = await first(db,
        "SELECT * FROM notes WHERE id = ? AND user_id = ? AND deleted_at IS NULL",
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
      const deletedAt = new Date().toISOString();
      const results = await db.batch([
        statement(db,
          "UPDATE notes SET deleted_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL",
          [deletedAt, id, userId]),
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
        "SELECT * FROM areas WHERE id = ? AND user_id = ? AND deleted_at IS NULL",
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
      const deletedAt = new Date().toISOString();
      const results = await db.batch([
        statement(db,
          "UPDATE areas SET deleted_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL",
          [deletedAt, id, userId]),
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
        "SELECT * FROM resources WHERE id = ? AND user_id = ? AND deleted_at IS NULL",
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
      const deletedAt = new Date().toISOString();
      const results = await db.batch([
        statement(db,
          "UPDATE resources SET deleted_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL",
          [deletedAt, id, userId]),
        metaStatement(db, userId, "initial_import_complete"),
      ]);
      if (Number(results[0].meta.changes) === 0) {
        throw new HttpError(404, "Resource not found.");
      }
      return noContent();
    }
    return methodNotAllowed(["PUT", "DELETE"]);
  }

  if (path === "/api/recurrences") {
    if (method === "GET") {
      const rows = await all(db, `
        SELECT r.id, r.template_task_id AS templateTaskId, r.frequency,
               r.interval_count AS intervalCount, r.start_date AS startDate,
               r.end_date AS endDate, r.status, t.title AS taskTitle
        FROM task_recurrences r
        JOIN tasks t ON t.id = r.template_task_id
        WHERE r.user_id = ? AND t.user_id = ?
        ORDER BY r.id DESC
      `, userId, userId);
      return jsonResponse(rows.map((row) => ({
        id: Number(row.id),
        templateTaskId: Number(row.templateTaskId),
        taskTitle: row.taskTitle,
        frequency: row.frequency,
        intervalCount: Number(row.intervalCount || 1),
        startDate: row.startDate,
        endDate: row.endDate || null,
        status: row.status,
      })));
    }
    return methodNotAllowed(["GET"]);
  }

  match = path.match(/^\/api\/recurrences\/([^/]+)$/);
  if (match) {
    const id = recordId(match[1]);
    const current = await first(
      db,
      "SELECT * FROM task_recurrences WHERE id = ? AND user_id = ?",
      id, userId,
    );
    if (!current) throw new HttpError(404, "Recurrence not found.");

    if (method === "PUT") {
      const input = (await readBody(request)) || {};
      const nextRec = validateRecurrenceInput({
        frequency: input.frequency ?? current.frequency,
        intervalCount: input.intervalCount ?? current.interval_count,
        startDate: input.startDate ?? current.start_date,
        endDate: input.endDate === undefined ? current.end_date : input.endDate,
        status: input.status ?? current.status,
      });

      await statement(db, `
        UPDATE task_recurrences
        SET frequency = ?, interval_count = ?, start_date = ?, end_date = ?, status = ?,
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ? AND user_id = ?
      `, [nextRec.frequency, nextRec.intervalCount, nextRec.startDate, nextRec.endDate, nextRec.status, id, userId]).run();

      if (nextRec.status === "active") {
        await materializeUserRecurrences(db, userId);
      }

      return jsonResponse({ id, templateTaskId: Number(current.template_task_id), ...nextRec });
    }
    if (method === "DELETE") {
      await statement(db, "DELETE FROM task_recurrences WHERE id = ? AND user_id = ?", [id, userId]).run();
      return noContent();
    }
    return methodNotAllowed(["PUT", "DELETE"]);
  }

  if (path === "/api/reminders") {
    if (method === "GET") {
      return jsonResponse(await listUserReminders(db, userId));
    }
    return methodNotAllowed(["GET"]);
  }

  match = path.match(/^\/api\/reminders\/([^/]+)$/);
  if (match) {
    const id = recordId(match[1]);
    if (method === "PUT") {
      const input = (await readBody(request)) || {};
      const status = typeof input.status === "string" ? input.status.trim().toLowerCase() : "";
      if (!REMINDER_STATUSES.has(status)) {
        throw new HttpError(400, "Reminder status must be pending, dismissed, or handled.");
      }
      const handledAt = status === "pending" ? null : new Date().toISOString();
      const result = await statement(db, `
        UPDATE task_reminders
        SET status = ?, handled_at = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ? AND user_id = ?
      `, [status, handledAt, id, userId]).run();
      if (Number(result.meta.changes) === 0) {
        throw new HttpError(404, "Reminder not found.");
      }
      const updated = (await listUserReminders(db, userId)).find((item) => item.id === id);
      return jsonResponse(updated || { id, status, handledAt });
    }
    return methodNotAllowed(["PUT"]);
  }

  if (path === "/api/recycle-bin") {
    if (method === "GET") {
      return jsonResponse(await listRecycleBin(db, userId));
    }
    if (method === "DELETE") {
      await emptyRecycleBin(db, userId);
      return noContent();
    }
    return methodNotAllowed(["GET", "DELETE"]);
  }

  if (path === "/api/recycle-bin/restore") {
    if (method !== "POST") return methodNotAllowed(["POST"]);
    const body = (await readBody(request)) || {};
    return jsonResponse(await restoreRecycleBinItem(db, userId, body.type, body.id));
  }

  match = path.match(/^\/api\/recycle-bin\/([^/]+)\/([^/]+)$/);
  if (match) {
    if (method !== "DELETE") return methodNotAllowed(["DELETE"]);
    await permanentlyDeleteRecycleBinItem(db, userId, match[1], match[2]);
    return noContent();
  }

  if (path === "/api/attachments") {
    if (method === "GET") {
      return jsonResponse(await listAttachments(db, userId, url.searchParams));
    }
    if (method === "POST") {
      return jsonResponse(await uploadAttachment(request, db, env, userId), 201);
    }
    return methodNotAllowed(["GET", "POST"]);
  }

  match = path.match(/^\/api\/attachments\/([^/]+)\/content$/);
  if (match) {
    if (method !== "GET") return methodNotAllowed(["GET"]);
    return serveAttachmentContent(request, db, env, userId, match[1]);
  }

  match = path.match(/^\/api\/attachments\/([^/]+)$/);
  if (match) {
    if (method !== "DELETE") return methodNotAllowed(["DELETE"]);
    await deleteAttachment(db, env, userId, match[1]);
    return noContent();
  }

  if (path === "/api/settings") {
    if (method === "GET") {
      return jsonResponse(
        await first(db,
          "SELECT profile, theme, timezone FROM user_settings WHERE user_id = ?",
          userId) || { profile: "User", theme: "dark", timezone: "UTC" },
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
    const workspaceContext = await selectWorkspaceContext(db, userId, message, { history });
    const references = buildWorkspaceReferences(workspaceContext);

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
            references,
            conversationId: updatedConversation.id,
            conversation: updatedConversation,
          },
          200,
          { "X-Conversation-Id": String(updatedConversation.id) },
        );
      }
      return jsonResponse(
        body.includeReferences === true
          ? { reply: trimmedReply, references }
          : { reply: trimmedReply },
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
