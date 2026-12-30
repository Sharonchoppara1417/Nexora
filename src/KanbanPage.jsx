import { useEffect, useMemo, useRef, useState } from "react";
import { formatShortDate, getTaskDeadlineStatus, toIsoDate } from "./calendarUtils";
import {
  groupTasksByStatus,
  KANBAN_COLUMNS,
  normalizeTaskPriority,
  normalizeTaskStatus,
  TASK_PRIORITIES,
} from "./kanbanUtils";

function KanbanTaskModal({
  mode,
  initialTask,
  initialStatus,
  projects,
  isSaving,
  onClose,
  onCreateTask,
  onUpdateTask,
  onGoToProjects,
}) {
  const [title, setTitle] = useState(initialTask?.title || "");
  const [projectId, setProjectId] = useState(
    initialTask?.projectId || projects[0]?.id || "",
  );
  const [status, setStatus] = useState(
    initialTask ? normalizeTaskStatus(initialTask) : initialStatus || "To Do",
  );
  const [priority, setPriority] = useState(
    initialTask ? normalizeTaskPriority(initialTask) : "Medium",
  );
  const [dueDate, setDueDate] = useState(initialTask?.dueDate || "");
  const [formError, setFormError] = useState("");

  const titleInputRef = useRef(null);
  const previousFocusRef = useRef(null);

  useEffect(() => {
    previousFocusRef.current = document.activeElement;
    const timer = setTimeout(() => {
      titleInputRef.current?.focus();
    }, 0);

    function handleKeyDown(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("keydown", handleKeyDown);
      if (previousFocusRef.current?.isConnected) {
        previousFocusRef.current.focus();
      }
    };
  }, [onClose]);

  async function handleSubmit(event) {
    event.preventDefault();
    const trimmed = title.trim();
    if (trimmed.length < 2) {
      setFormError("Task title must contain at least 2 characters.");
      return;
    }
    if (!projectId) {
      setFormError("Select a project for this task.");
      return;
    }

    setFormError("");
    const payload = {
      title: trimmed,
      projectId: Number(projectId),
      status,
      priority,
      dueDate: dueDate || null,
    };

    const ok = mode === "create"
      ? await onCreateTask(payload)
      : await onUpdateTask(initialTask.id, payload);
    if (ok) onClose();
  }

  return (
    <div
      className="confirm-dialog-overlay"
      onClick={onClose}
      role="presentation"
    >
      <section
        className="confirm-dialog calendar-task-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="kanban-modal-title"
        tabIndex="-1"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="calendar-modal-header">
          <h2 id="kanban-modal-title">
            {mode === "create" ? "Create Kanban Task" : "Edit Task Details"}
          </h2>
          <button
            type="button"
            className="calendar-modal-close"
            onClick={onClose}
            aria-label="Close task dialog"
          >
            ×
          </button>
        </div>

        {projects.length === 0 ? (
          <div className="calendar-modal-empty">
            <p>Create a project before adding tasks to the Kanban board.</p>
            <div className="confirm-dialog-actions">
              <button type="button" className="cancel-button" onClick={onClose}>
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onGoToProjects();
                }}
              >
                Go to Projects
              </button>
            </div>
          </div>
        ) : (
          <form className="calendar-modal-form" onSubmit={handleSubmit}>
            <div className="workspace-field">
              <label htmlFor="kanban-task-title">Task title</label>
              <input
                id="kanban-task-title"
                ref={titleInputRef}
                type="text"
                value={title}
                onChange={(event) => {
                  setTitle(event.target.value);
                  setFormError("");
                }}
                placeholder="Enter task title"
              />
            </div>

            <div className="workspace-field">
              <label htmlFor="kanban-task-project">Project</label>
              <select
                id="kanban-task-project"
                value={projectId}
                onChange={(event) => setProjectId(event.target.value)}
              >
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="kanban-modal-two-col">
              <div className="workspace-field">
                <label htmlFor="kanban-task-status">Column / Status</label>
                <select
                  id="kanban-task-status"
                  value={status}
                  onChange={(event) => setStatus(event.target.value)}
                >
                  {KANBAN_COLUMNS.map((col) => (
                    <option key={col} value={col}>
                      {col}
                    </option>
                  ))}
                </select>
              </div>

              <div className="workspace-field">
                <label htmlFor="kanban-task-priority">Priority</label>
                <select
                  id="kanban-task-priority"
                  value={priority}
                  onChange={(event) => setPriority(event.target.value)}
                >
                  {TASK_PRIORITIES.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="workspace-field">
              <label htmlFor="kanban-task-due-date">Due date</label>
              <div className="calendar-date-input-row">
                <input
                  id="kanban-task-due-date"
                  type="date"
                  value={dueDate}
                  onChange={(event) => setDueDate(event.target.value)}
                />
                {dueDate && (
                  <button
                    type="button"
                    className="secondary-action"
                    onClick={() => setDueDate("")}
                  >
                    Clear date
                  </button>
                )}
              </div>
            </div>

            {formError && (
              <small className="form-error" role="alert">
                {formError}
              </small>
            )}

            <div className="confirm-dialog-actions">
              <button
                type="button"
                className="cancel-button"
                onClick={onClose}
                disabled={isSaving}
              >
                Cancel
              </button>
              <button type="submit" disabled={isSaving}>
                {isSaving
                  ? "Saving..."
                  : mode === "create"
                    ? "Create Task"
                    : "Save Changes"}
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}

export default function KanbanPage({
  tasks,
  projects,
  isLoadingWorkspace,
  workspaceError,
  isSaving,
  onRetryWorkspace,
  onCreateTask,
  onUpdateTask,
  onGoToProjects,
}) {
  const [todayIso] = useState(() => toIsoDate(new Date()));
  const [filterProjectId, setFilterProjectId] = useState("All");
  const [filterPriority, setFilterPriority] = useState("All");
  const [draggedTaskId, setDraggedTaskId] = useState(null);
  const [dragOverColumn, setDragOverColumn] = useState("");
  const [modalState, setModalState] = useState(null);

  const grouped = useMemo(
    () =>
      groupTasksByStatus(tasks, {
        projectId: filterProjectId,
        priority: filterPriority,
      }),
    [tasks, filterProjectId, filterPriority],
  );

  function handleDragStart(event, taskId) {
    setDraggedTaskId(taskId);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", String(taskId));
  }

  function handleDragEnd() {
    setDraggedTaskId(null);
    setDragOverColumn("");
  }

  function handleDragOver(event, column) {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (dragOverColumn !== column) {
      setDragOverColumn(column);
    }
  }

  async function handleDrop(event, targetColumn) {
    event.preventDefault();
    setDragOverColumn("");
    const rawId = event.dataTransfer.getData("text/plain");
    const taskId = Number(rawId || draggedTaskId);
    setDraggedTaskId(null);
    if (!Number.isSafeInteger(taskId) || taskId < 1) return;

    const task = tasks.find((item) => item.id === taskId);
    if (!task) return;
    if (normalizeTaskStatus(task) === targetColumn) return;

    await onUpdateTask(taskId, { status: targetColumn });
  }

  return (
    <section className="panel page-panel kanban-page">
      <div className="page-section-heading calendar-header-row">
        <div>
          <h2>Kanban Board</h2>
          <p>Organize work across To Do, In Progress, and Done.</p>
        </div>
        <button
          type="button"
          className="calendar-new-task-btn"
          onClick={() => setModalState({ mode: "create", status: "To Do", task: null })}
          disabled={isLoadingWorkspace || isSaving}
        >
          + New Task
        </button>
      </div>

      {workspaceError ? (
        <div className="calendar-state-card" role="alert">
          <h3>Unable to load Kanban board</h3>
          <p>{workspaceError}</p>
          <button type="button" onClick={onRetryWorkspace}>
            Retry
          </button>
        </div>
      ) : isLoadingWorkspace ? (
        <div className="calendar-state-card" role="status">
          <p>Loading your Kanban board…</p>
        </div>
      ) : (
        <>
          <div className="kanban-filters">
            <div className="workspace-field">
              <label htmlFor="kanban-filter-project">Filter by project</label>
              <select
                id="kanban-filter-project"
                value={filterProjectId}
                onChange={(event) => setFilterProjectId(event.target.value)}
              >
                <option value="All">All Projects</option>
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="workspace-field">
              <label htmlFor="kanban-filter-priority">Filter by priority</label>
              <select
                id="kanban-filter-priority"
                value={filterPriority}
                onChange={(event) => setFilterPriority(event.target.value)}
              >
                <option value="All">All Priorities</option>
                {TASK_PRIORITIES.map((priority) => (
                  <option key={priority} value={priority}>
                    {priority}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="kanban-board" role="region" aria-label="Kanban columns">
            {KANBAN_COLUMNS.map((column) => {
              const columnTasks = grouped[column] || [];
              const isDropActive = dragOverColumn === column;

              return (
                <section
                  key={column}
                  className={`kanban-column ${isDropActive ? "drop-active" : ""}`}
                  aria-label={`${column} column`}
                  onDragOver={(event) => handleDragOver(event, column)}
                  onDragLeave={() => {
                    if (dragOverColumn === column) setDragOverColumn("");
                  }}
                  onDrop={(event) => void handleDrop(event, column)}
                >
                  <header className="kanban-column-header">
                    <div className="kanban-column-title-row">
                      <h3>{column}</h3>
                      <span className="count-label">{columnTasks.length}</span>
                    </div>
                    <button
                      type="button"
                      className="calendar-day-add"
                      aria-label={`Add task to ${column}`}
                      title={`Add task to ${column}`}
                      onClick={() =>
                        setModalState({ mode: "create", status: column, task: null })
                      }
                      disabled={isSaving}
                    >
                      +
                    </button>
                  </header>

                  <div className="kanban-column-list" role="list">
                    {columnTasks.length === 0 ? (
                      <div className="kanban-column-empty">
                        <p>No tasks in {column}.</p>
                      </div>
                    ) : (
                      columnTasks.map((task) => {
                        const priorityClass = task.priority.toLowerCase();
                        const deadlineStatus = getTaskDeadlineStatus(task, todayIso);

                        return (
                          <article
                            key={task.id}
                            role="listitem"
                            draggable={!isSaving}
                            onDragStart={(event) => handleDragStart(event, task.id)}
                            onDragEnd={handleDragEnd}
                            className={`kanban-card ${draggedTaskId === task.id ? "dragging" : ""}`}
                          >
                            <div className="kanban-card-top">
                              <button
                                type="button"
                                className="kanban-card-title-btn"
                                onClick={() =>
                                  setModalState({
                                    mode: "edit",
                                    status: column,
                                    task,
                                  })
                                }
                              >
                                {task.title}
                              </button>
                            </div>

                            <div className="kanban-card-badges">
                              <span className={`priority-badge priority-${priorityClass}`}>
                                {task.priority}
                              </span>
                              {task.dueDate && (
                                <span className={`calendar-status-badge status-${deadlineStatus}`}>
                                  {formatShortDate(task.dueDate)}
                                </span>
                              )}
                            </div>

                            <div className="kanban-card-footer">
                              <span className="kanban-card-project">{task.project}</span>
                              <label className="sr-only" htmlFor={`kanban-move-${task.id}`}>
                                Move {task.title} to column
                              </label>
                              <select
                                id={`kanban-move-${task.id}`}
                                className="kanban-card-move-select"
                                value={column}
                                disabled={isSaving}
                                onChange={(event) =>
                                  void onUpdateTask(task.id, { status: event.target.value })
                                }
                              >
                                {KANBAN_COLUMNS.map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </article>
                        );
                      })
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        </>
      )}

      {modalState && (
        <KanbanTaskModal
          mode={modalState.mode}
          initialTask={modalState.task}
          initialStatus={modalState.status}
          projects={projects}
          isSaving={isSaving}
          onClose={() => setModalState(null)}
          onCreateTask={onCreateTask}
          onUpdateTask={onUpdateTask}
          onGoToProjects={onGoToProjects}
        />
      )}
    </section>
  );
}
