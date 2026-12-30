import { useEffect, useMemo, useRef, useState } from "react";
import {
  addDays,
  addMonths,
  formatCalendarHeading,
  formatShortDate,
  getMonthGridDays,
  getTaskDeadlineStatus,
  getWeekDays,
  toIsoDate,
} from "./calendarUtils";

const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const STATUS_LABELS = {
  overdue: "Overdue",
  today: "Due Today",
  upcoming: "Upcoming",
  completed: "Completed",
  unscheduled: "No deadline",
};

function TaskDeadlineModal({
  mode,
  initialTask,
  initialDate,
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
  const [dueDate, setDueDate] = useState(
    initialTask?.dueDate ?? initialDate ?? "",
  );
  const [completed, setCompleted] = useState(Boolean(initialTask?.completed));
  const [formError, setFormError] = useState("");

  const dialogRef = useRef(null);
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
    if (mode === "create") {
      const ok = await onCreateTask({
        title: trimmed,
        projectId: Number(projectId),
        dueDate: dueDate || null,
        completed: false,
      });
      if (ok) onClose();
    } else {
      const ok = await onUpdateTask(initialTask.id, {
        title: trimmed,
        projectId: Number(projectId),
        dueDate: dueDate || null,
        completed,
      });
      if (ok) onClose();
    }
  }

  return (
    <div
      className="confirm-dialog-overlay"
      onClick={onClose}
      role="presentation"
    >
      <section
        ref={dialogRef}
        className="confirm-dialog calendar-task-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="calendar-modal-title"
        tabIndex="-1"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="calendar-modal-header">
          <h2 id="calendar-modal-title">
            {mode === "create" ? "Schedule Task Deadline" : "Task Details & Deadline"}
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
            <p>Create a project before adding tasks and deadlines.</p>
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
              <label htmlFor="calendar-task-title">Task title</label>
              <input
                id="calendar-task-title"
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
              <label htmlFor="calendar-task-project">Project</label>
              <select
                id="calendar-task-project"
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

            <div className="workspace-field">
              <label htmlFor="calendar-task-due-date">Due date</label>
              <div className="calendar-date-input-row">
                <input
                  id="calendar-task-due-date"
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

            {mode === "edit" && (
              <label className="calendar-modal-checkbox">
                <input
                  type="checkbox"
                  checked={completed}
                  onChange={(event) => setCompleted(event.target.checked)}
                />
                <span>Mark task as completed</span>
              </label>
            )}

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

export default function CalendarPage({
  tasks,
  projects,
  isLoadingWorkspace,
  workspaceError,
  isSaving,
  onRetryWorkspace,
  onCreateTask,
  onUpdateTask,
  onToggleTask,
  onGoToProjects,
}) {
  const [todayIso] = useState(() => toIsoDate(new Date()));
  const [view, setView] = useState("month");
  const [anchorDate, setAnchorDate] = useState(todayIso);
  const [modalState, setModalState] = useState(null);

  const tasksByDate = useMemo(() => {
    const map = new Map();
    for (const task of tasks) {
      if (!task.dueDate) continue;
      const list = map.get(task.dueDate) || [];
      list.push(task);
      map.set(task.dueDate, list);
    }
    return map;
  }, [tasks]);

  const summary = useMemo(() => {
    let overdue = 0;
    let today = 0;
    let upcoming = 0;
    let completed = 0;
    const unscheduled = [];

    for (const task of tasks) {
      const status = getTaskDeadlineStatus(task, todayIso);
      if (status === "overdue") overdue += 1;
      else if (status === "today") today += 1;
      else if (status === "upcoming") upcoming += 1;
      else if (status === "completed") completed += 1;
      else unscheduled.push(task);
    }

    return { overdue, today, upcoming, completed, unscheduled };
  }, [tasks, todayIso]);

  const monthDays = useMemo(() => getMonthGridDays(anchorDate), [anchorDate]);
  const weekDays = useMemo(() => getWeekDays(anchorDate), [anchorDate]);
  const dayTasks = useMemo(
    () => tasksByDate.get(anchorDate) || [],
    [tasksByDate, anchorDate],
  );

  const visibleScheduledCount = useMemo(() => {
    if (view === "month") {
      return monthDays.reduce(
        (sum, day) => sum + (tasksByDate.get(day.iso)?.length || 0),
        0,
      );
    }
    if (view === "week") {
      return weekDays.reduce(
        (sum, day) => sum + (tasksByDate.get(day.iso)?.length || 0),
        0,
      );
    }
    return dayTasks.length;
  }, [view, monthDays, weekDays, dayTasks, tasksByDate]);

  function handleNavigate(direction) {
    if (view === "month") {
      setAnchorDate((prev) => addMonths(prev, direction));
    } else if (view === "week") {
      setAnchorDate((prev) => addDays(prev, direction * 7));
    } else {
      setAnchorDate((prev) => addDays(prev, direction));
    }
  }

  function openCreateModal(dateIso = anchorDate) {
    setModalState({
      mode: "create",
      initialDate: dateIso,
      task: null,
    });
  }

  function openEditModal(task) {
    setModalState({
      mode: "edit",
      initialDate: task.dueDate || anchorDate,
      task,
    });
  }

  return (
    <section className="panel page-panel calendar-page">
      <div className="page-section-heading calendar-header-row">
        <div>
          <h2>Calendar &amp; Deadlines</h2>
          <p>Track due dates, overdue tasks, and upcoming milestones.</p>
        </div>
        <button
          type="button"
          className="calendar-new-task-btn"
          onClick={() => openCreateModal(anchorDate)}
          disabled={isLoadingWorkspace || isSaving}
        >
          + Schedule Task
        </button>
      </div>

      {workspaceError ? (
        <div className="calendar-state-card" role="alert">
          <h3>Unable to load calendar</h3>
          <p>{workspaceError}</p>
          <button type="button" onClick={onRetryWorkspace}>
            Retry
          </button>
        </div>
      ) : isLoadingWorkspace ? (
        <div className="calendar-state-card" role="status">
          <p>Loading your scheduled tasks…</p>
        </div>
      ) : (
        <>
          <div className="calendar-summary-strip" aria-label="Deadline summary">
            <div className="calendar-summary-chip overdue">
              <span>Overdue</span>
              <strong>{summary.overdue}</strong>
            </div>
            <div className="calendar-summary-chip today">
              <span>Due Today</span>
              <strong>{summary.today}</strong>
            </div>
            <div className="calendar-summary-chip upcoming">
              <span>Upcoming</span>
              <strong>{summary.upcoming}</strong>
            </div>
            <div className="calendar-summary-chip completed">
              <span>Completed</span>
              <strong>{summary.completed}</strong>
            </div>
          </div>

          <div className="calendar-toolbar">
            <div className="calendar-nav-controls">
              <button
                type="button"
                className="calendar-nav-btn"
                aria-label={`Previous ${view}`}
                onClick={() => handleNavigate(-1)}
              >
                ‹
              </button>
              <button
                type="button"
                className="calendar-today-btn"
                onClick={() => setAnchorDate(todayIso)}
              >
                Today
              </button>
              <button
                type="button"
                className="calendar-nav-btn"
                aria-label={`Next ${view}`}
                onClick={() => handleNavigate(1)}
              >
                ›
              </button>
              <h3 className="calendar-current-heading">
                {formatCalendarHeading(view, anchorDate)}
              </h3>
            </div>

            <div className="calendar-view-switcher" role="group" aria-label="Calendar view">
              {[
                { key: "month", label: "Month" },
                { key: "week", label: "Week" },
                { key: "day", label: "Day" },
              ].map((option) => (
                <button
                  key={option.key}
                  type="button"
                  className={view === option.key ? "active" : ""}
                  aria-pressed={view === option.key}
                  onClick={() => setView(option.key)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          {view === "month" && (
            <div className="calendar-month-wrapper">
              <div className="calendar-weekdays" aria-hidden="true">
                {WEEKDAY_LABELS.map((day) => (
                  <div key={day} className="calendar-weekday">
                    {day}
                  </div>
                ))}
              </div>
              <div className="calendar-month-grid" role="grid" aria-label="Month calendar">
                {monthDays.map((cell) => {
                  const cellTasks = tasksByDate.get(cell.iso) || [];
                  const isToday = cell.iso === todayIso;
                  const isSelected = cell.iso === anchorDate;

                  return (
                    <div
                      key={cell.iso}
                      role="gridcell"
                      className={`calendar-day-cell ${cell.inCurrentMonth ? "" : "outside-month"} ${isToday ? "is-today" : ""} ${isSelected ? "is-selected" : ""}`}
                      onClick={() => setAnchorDate(cell.iso)}
                    >
                      <div className="calendar-day-cell-top">
                        <button
                          type="button"
                          className="calendar-day-number"
                          aria-label={`Select ${formatShortDate(cell.iso)}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            setAnchorDate(cell.iso);
                            setView("day");
                          }}
                        >
                          {cell.dayNumber}
                        </button>
                        <button
                          type="button"
                          className="calendar-day-add"
                          aria-label={`Schedule task for ${formatShortDate(cell.iso)}`}
                          title="Schedule task"
                          onClick={(event) => {
                            event.stopPropagation();
                            openCreateModal(cell.iso);
                          }}
                        >
                          +
                        </button>
                      </div>

                      <div className="calendar-day-tasks">
                        {cellTasks.slice(0, 3).map((task) => {
                          const status = getTaskDeadlineStatus(task, todayIso);
                          return (
                            <button
                              key={task.id}
                              type="button"
                              className={`calendar-task-pill status-${status}`}
                              onClick={(event) => {
                                event.stopPropagation();
                                openEditModal(task);
                              }}
                              title={`${task.title} (${STATUS_LABELS[status]})`}
                            >
                              <span className="calendar-task-pill-title">
                                {task.title}
                              </span>
                            </button>
                          );
                        })}
                        {cellTasks.length > 3 && (
                          <button
                            type="button"
                            className="calendar-more-link"
                            onClick={(event) => {
                              event.stopPropagation();
                              setAnchorDate(cell.iso);
                              setView("day");
                            }}
                          >
                            +{cellTasks.length - 3} more
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {view === "week" && (
            <div className="calendar-week-grid" role="list" aria-label="Week schedule">
              {weekDays.map((day, idx) => {
                const dayList = tasksByDate.get(day.iso) || [];
                const isToday = day.iso === todayIso;
                return (
                  <div
                    key={day.iso}
                    role="listitem"
                    className={`calendar-week-column ${isToday ? "is-today" : ""}`}
                  >
                    <div className="calendar-week-column-header">
                      <button
                        type="button"
                        className="calendar-week-day-btn"
                        onClick={() => {
                          setAnchorDate(day.iso);
                          setView("day");
                        }}
                      >
                        <span className="calendar-week-day-name">
                          {WEEKDAY_LABELS[idx]}
                        </span>
                        <strong className="calendar-week-day-num">
                          {day.dayNumber}
                        </strong>
                      </button>
                      <button
                        type="button"
                        className="calendar-day-add"
                        aria-label={`Schedule task for ${formatShortDate(day.iso)}`}
                        onClick={() => openCreateModal(day.iso)}
                      >
                        +
                      </button>
                    </div>
                    <div className="calendar-week-tasks">
                      {dayList.length === 0 ? (
                        <p className="calendar-week-empty">No deadlines</p>
                      ) : (
                        dayList.map((task) => {
                          const status = getTaskDeadlineStatus(task, todayIso);
                          return (
                            <button
                              key={task.id}
                              type="button"
                              className={`calendar-task-card status-${status}`}
                              onClick={() => openEditModal(task)}
                            >
                              <span className="calendar-task-card-title">
                                {task.title}
                              </span>
                              <span className="calendar-task-card-meta">
                                {task.project} · {STATUS_LABELS[status]}
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {view === "day" && (
            <div className="calendar-day-view">
              <div className="calendar-day-view-header">
                <div>
                  <h3>{formatShortDate(anchorDate)}</h3>
                  <p>
                    {dayTasks.length === 0
                      ? "No tasks due on this date."
                      : `${dayTasks.length} ${dayTasks.length === 1 ? "task" : "tasks"} scheduled`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => openCreateModal(anchorDate)}
                >
                  + Add Task for This Day
                </button>
              </div>

              {dayTasks.length === 0 ? (
                <div className="calendar-empty-state">
                  <p>Your schedule is clear for {formatShortDate(anchorDate)}.</p>
                </div>
              ) : (
                <div className="calendar-day-list" role="list" aria-label="Tasks due">
                  {dayTasks.map((task) => {
                    const status = getTaskDeadlineStatus(task, todayIso);
                    return (
                      <div
                        key={task.id}
                        role="listitem"
                        className={`calendar-day-task-row status-${status}`}
                      >
                        <label className="task-label">
                          <input
                            type="checkbox"
                            checked={task.completed}
                            disabled={isSaving}
                            onChange={() => onToggleTask(task.id)}
                            aria-label={`Mark ${task.title} complete`}
                          />
                          <span className={task.completed ? "completed-task" : ""}>
                            {task.title}
                          </span>
                        </label>
                        <div className="calendar-day-task-meta">
                          <span className="calendar-project-tag">{task.project}</span>
                          <span className={`calendar-status-badge status-${status}`}>
                            {STATUS_LABELS[status]}
                          </span>
                          <button
                            type="button"
                            className="secondary-action"
                            onClick={() => openEditModal(task)}
                          >
                            Edit
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {view !== "day" && visibleScheduledCount === 0 && (
            <div className="calendar-empty-state">
              <p>
                No task deadlines in this {view}. Select any day or click{" "}
                <strong>+ Schedule Task</strong> to set a deadline.
              </p>
            </div>
          )}

          {summary.unscheduled.length > 0 && (
            <section className="calendar-unscheduled" aria-label="Unscheduled tasks">
              <div className="calendar-unscheduled-header">
                <h3>Unscheduled Tasks</h3>
                <span className="count-label">{summary.unscheduled.length}</span>
              </div>
              <div className="calendar-unscheduled-list">
                {summary.unscheduled.map((task) => (
                  <button
                    key={task.id}
                    type="button"
                    className="calendar-unscheduled-item"
                    onClick={() => openEditModal(task)}
                  >
                    <span className="calendar-unscheduled-title">{task.title}</span>
                    <span className="calendar-unscheduled-meta">
                      {task.project} · Set deadline
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </>
      )}

      {modalState && (
        <TaskDeadlineModal
          mode={modalState.mode}
          initialTask={modalState.task}
          initialDate={modalState.initialDate}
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
