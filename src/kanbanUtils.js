export const KANBAN_COLUMNS = ["To Do", "In Progress", "Done"];
export const TASK_PRIORITIES = ["High", "Medium", "Low"];

export function normalizeTaskStatus(task) {
  if (task?.status && KANBAN_COLUMNS.includes(task.status)) {
    return task.status;
  }
  return task?.completed ? "Done" : "To Do";
}

export function normalizeTaskPriority(task) {
  if (task?.priority && TASK_PRIORITIES.includes(task.priority)) {
    return task.priority;
  }
  return "Medium";
}

export function groupTasksByStatus(
  tasks,
  { projectId = "All", priority = "All" } = {},
) {
  const groups = {
    "To Do": [],
    "In Progress": [],
    Done: [],
  };

  for (const task of tasks) {
    if (projectId !== "All" && String(task.projectId) !== String(projectId)) {
      continue;
    }
    const taskPriority = normalizeTaskPriority(task);
    if (priority !== "All" && taskPriority !== priority) {
      continue;
    }
    const status = normalizeTaskStatus(task);
    groups[status].push({
      ...task,
      status,
      priority: taskPriority,
    });
  }

  return groups;
}
