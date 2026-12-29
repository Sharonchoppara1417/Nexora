import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const databasePath = path.resolve(projectRoot, process.argv[2] || "server/data/researchflow.sqlite");
const outputPath = process.argv[3]
  ? path.resolve(process.argv[3])
  : path.join(os.tmpdir(), `researchflow-d1-data-${Date.now()}.sql`);

if (!fs.existsSync(databasePath)) {
  throw new Error(`SQLite database not found: ${databasePath}`);
}

function sqlValue(value) {
  if (value === null) return "NULL";
  if (typeof value === "number" || typeof value === "bigint") return String(value);
  if (typeof value === "string") return `'${value.replace(/'/g, "''")}'`;
  throw new TypeError(`Unsupported SQLite value type: ${typeof value}`);
}

function exportTable(db, table, columns, orderBy) {
  const rows = db.prepare(`SELECT ${columns.join(", ")} FROM ${table} ORDER BY ${orderBy}`).all();
  return rows.map((row) =>
    `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map((column) => sqlValue(row[column])).join(", ")});`
  );
}

const db = new DatabaseSync(databasePath, { readOnly: true });
try {
  db.exec("PRAGMA query_only = ON");
  const lines = [
    "-- ResearchFlow local SQLite data export. Keep this file private; do not commit it.",
    ...exportTable(db, "projects", [
      "id", "name", "category", "priority", "status", "created_at", "updated_at",
    ], "id"),
    ...exportTable(db, "tasks", [
      "id", "title", "project_id", "completed", "created_at", "updated_at",
    ], "id"),
    ...exportTable(db, "notes", [
      "id", "title", "category", "date", "color", "content", "created_at", "updated_at",
    ], "id"),
    ...exportTable(db, "areas", [
      "id", "name", "description", "category", "created_at", "updated_at",
    ], "id"),
    ...exportTable(db, "resources", [
      "id", "title", "url", "category", "created_at", "updated_at",
    ], "id"),
    ...exportTable(db, "user_settings", ["id", "profile", "theme", "updated_at"], "id"),
    ...exportTable(db, "qassist_conversations", [
      "id", "title", "created_at", "updated_at",
    ], "id"),
    ...exportTable(db, "qassist_messages", [
      "id", "conversation_id", "role", "text", "created_at",
    ], "id"),
    ...exportTable(db, "workspace_meta", ["key", "value"], "key"),
  ];

  fs.writeFileSync(outputPath, `${lines.join("\n")}\n`, { flag: "wx" });
} finally {
  db.close();
}

console.log(`Exported local ResearchFlow data to: ${outputPath}`);
console.log("This file may contain private workspace data. Do not commit or share it.");
