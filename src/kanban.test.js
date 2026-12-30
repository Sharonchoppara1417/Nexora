import assert from "node:assert/strict";
import test from "node:test";
import {
  groupTasksByStatus,
  KANBAN_COLUMNS,
  normalizeTaskPriority,
  normalizeTaskStatus,
} from "./kanbanUtils.js";

test("normalizeTaskStatus maps explicit statuses and falls back to completed state", () => {
  assert.deepEqual(KANBAN_COLUMNS, ["To Do", "In Progress", "Done"]);
  assert.equal(normalizeTaskStatus({ status: "In Progress", completed: false }), "In Progress");
  assert.equal(normalizeTaskStatus({ completed: true }), "Done");
  assert.equal(normalizeTaskStatus({ completed: false }), "To Do");
});

test("normalizeTaskPriority defaults to Medium for missing or unknown priorities", () => {
  assert.equal(normalizeTaskPriority({ priority: "High" }), "High");
  assert.equal(normalizeTaskPriority({}), "Medium");
  assert.equal(normalizeTaskPriority({ priority: "Unknown" }), "Medium");
});

test("groupTasksByStatus groups tasks into columns, handles empty columns, and applies filters", () => {
  const sampleTasks = [
    { id: 1, title: "Task 1", projectId: 10, status: "To Do", priority: "High", completed: false },
    { id: 2, title: "Task 2", projectId: 10, status: "Done", priority: "Low", completed: true },
    { id: 3, title: "Task 3", projectId: 20, status: "To Do", priority: "Medium", completed: false },
  ];

  const all = groupTasksByStatus(sampleTasks);
  assert.equal(all["To Do"].length, 2);
  assert.equal(all["In Progress"].length, 0);
  assert.equal(all.Done.length, 1);

  const filtered = groupTasksByStatus(sampleTasks, { projectId: "10", priority: "High" });
  assert.equal(filtered["To Do"].length, 1);
  assert.equal(filtered["To Do"][0].id, 1);
  assert.equal(filtered.Done.length, 0);
});
