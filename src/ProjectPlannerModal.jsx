import { useEffect, useRef, useState } from "react";
import { apiRequest } from "./api";
import { toIsoDate } from "./calendarUtils";

export default function ProjectPlannerModal({
  isSaving,
  onClose,
  onPlanSaved,
  onShowToast,
  onSessionExpired,
}) {
  const [todayIso] = useState(() => toIsoDate(new Date()));
  const [idea, setIdea] = useState("");
  const [projectNameInput, setProjectNameInput] = useState("");
  const [descriptionInput, setDescriptionInput] = useState("");
  const [durationInput, setDurationInput] = useState("");
  const [preferredPriority, setPreferredPriority] = useState("Medium");
  const [constraintsInput, setConstraintsInput] = useState("");

  const [plan, setPlan] = useState(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState("");
  const [confirmSave, setConfirmSave] = useState(false);

  const ideaInputRef = useRef(null);
  const previousFocusRef = useRef(null);

  useEffect(() => {
    previousFocusRef.current = document.activeElement;
    const timer = setTimeout(() => {
      ideaInputRef.current?.focus();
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

  async function handleGenerate(event) {
    event.preventDefault();
    const trimmedIdea = idea.trim();
    if (trimmedIdea.length < 5) {
      setError("Describe your project idea in at least 5 characters.");
      return;
    }

    setIsGenerating(true);
    setError("");
    setConfirmSave(false);

    try {
      const result = await apiRequest("/projects/plan", {
        method: "POST",
        body: {
          idea: trimmedIdea,
          projectName: projectNameInput.trim(),
          description: descriptionInput.trim(),
          duration: durationInput.trim(),
          preferredPriority,
          constraints: constraintsInput.trim(),
          today: todayIso,
        },
      });

      const normalized = {
        ...result.plan,
        milestones: (result.plan.milestones || []).map((m, mIdx) => ({
          id: `ms-${mIdx}`,
          title: m.title,
          tasks: (m.tasks || []).map((t, tIdx) => ({
            id: `ms-${mIdx}-t-${tIdx}`,
            selected: true,
            title: t.title,
            priority: t.priority || "Medium",
            dueDate: t.dueDate || "",
            dependsOn: t.dependsOn || "",
          })),
        })),
      };
      setPlan(normalized);
    } catch (err) {
      if (err?.status === 401) {
        onSessionExpired?.();
        onClose();
        return;
      }
      setError(err?.message || "Unable to generate project plan.");
    } finally {
      setIsGenerating(false);
    }
  }

  function updateTaskField(milestoneId, taskId, field, value) {
    setPlan((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        milestones: prev.milestones.map((m) => {
          if (m.id !== milestoneId) return m;
          return {
            ...m,
            tasks: m.tasks.map((t) => (t.id === taskId ? { ...t, [field]: value } : t)),
          };
        }),
      };
    });
  }

  const selectedTasks = plan
    ? plan.milestones.flatMap((m) => m.tasks.filter((t) => t.selected && t.title.trim().length >= 2))
    : [];

  async function handleConfirmCommit() {
    if (!plan || selectedTasks.length === 0) return;
    setError("");
    try {
      const saved = await apiRequest("/projects/plan/commit", {
        method: "POST",
        body: {
          projectName: plan.projectName,
          category: plan.category,
          priority: plan.priority,
          tasks: selectedTasks.map((t) => ({
            title: t.title.trim(),
            priority: t.priority,
            dueDate: t.dueDate || null,
          })),
        },
      });
      onPlanSaved?.(saved);
      onShowToast?.(
        `Created project "${saved.project.name}" with ${saved.tasks.length} tasks!`,
        "success",
      );
      onClose();
    } catch (err) {
      if (err?.status === 401) {
        onSessionExpired?.();
        onClose();
        return;
      }
      setConfirmSave(false);
      setError(err?.message || "Unable to save project plan.");
    }
  }

  return (
    <div className="confirm-dialog-overlay" onClick={onClose} role="presentation">
      <section
        className="confirm-dialog planner-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="planner-modal-title"
        tabIndex="-1"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="calendar-modal-header">
          <div>
            <h2 id="planner-modal-title">AI Project Planner</h2>
            <p className="reminders-timezone-note">
              Generate an editable milestone and task proposal before saving.
            </p>
          </div>
          <button
            type="button"
            className="calendar-modal-close"
            onClick={onClose}
            aria-label="Close AI Project Planner"
          >
            ×
          </button>
        </div>

        <form className="planner-form" onSubmit={handleGenerate}>
          <div className="workspace-field">
            <label htmlFor="planner-idea">Project idea or objective *</label>
            <textarea
              id="planner-idea"
              ref={ideaInputRef}
              rows={2}
              value={idea}
              onChange={(event) => {
                setIdea(event.target.value);
                setError("");
              }}
              placeholder="e.g., Launch a portfolio website with blog and contact form"
            />
          </div>

          <div className="planner-optional-grid">
            <div className="workspace-field">
              <label htmlFor="planner-name">Project name (optional)</label>
              <input
                id="planner-name"
                type="text"
                value={projectNameInput}
                onChange={(event) => setProjectNameInput(event.target.value)}
                placeholder="Leave blank to suggest"
              />
            </div>

            <div className="workspace-field">
              <label htmlFor="planner-duration">Expected duration (optional)</label>
              <input
                id="planner-duration"
                type="text"
                value={durationInput}
                onChange={(event) => setDurationInput(event.target.value)}
                placeholder="e.g., 2 weeks"
              />
            </div>

            <div className="workspace-field">
              <label htmlFor="planner-priority">Preferred priority</label>
              <select
                id="planner-priority"
                value={preferredPriority}
                onChange={(event) => setPreferredPriority(event.target.value)}
              >
                <option value="Low">Low</option>
                <option value="Medium">Medium</option>
                <option value="High">High</option>
              </select>
            </div>

            <div className="workspace-field">
              <label htmlFor="planner-constraints">Constraints (optional)</label>
              <input
                id="planner-constraints"
                type="text"
                value={constraintsInput}
                onChange={(event) => setConstraintsInput(event.target.value)}
                placeholder="e.g., Weekend evenings only"
              />
            </div>
          </div>

          <div className="workspace-field">
            <label htmlFor="planner-description">Description (optional)</label>
            <input
              id="planner-description"
              type="text"
              value={descriptionInput}
              onChange={(event) => setDescriptionInput(event.target.value)}
              placeholder="Additional context or goals"
            />
          </div>

          <div className="planner-generate-row">
            <button type="submit" disabled={isGenerating || isSaving}>
              {isGenerating
                ? "Generating Proposal..."
                : plan
                  ? "Regenerate Plan"
                  : "Generate Proposal"}
            </button>
          </div>
        </form>

        {error && (
          <small className="form-error planner-error" role="alert">
            {error}
          </small>
        )}

        {plan && (
          <div className="planner-proposal" aria-label="Generated project proposal">
            <div className="planner-proposal-banner">
              <span className="summarizer-badge ai">AI Proposal</span>
              <span>Review and edit below. Nothing is saved until you confirm.</span>
            </div>

            <div className="planner-proposal-meta">
              <div className="workspace-field">
                <label htmlFor="proposal-project-name">Project name</label>
                <input
                  id="proposal-project-name"
                  type="text"
                  value={plan.projectName}
                  onChange={(event) =>
                    setPlan((prev) => ({ ...prev, projectName: event.target.value }))
                  }
                />
              </div>

              <div className="workspace-field">
                <label htmlFor="proposal-project-category">Category</label>
                <select
                  id="proposal-project-category"
                  value={plan.category}
                  onChange={(event) =>
                    setPlan((prev) => ({ ...prev, category: event.target.value }))
                  }
                >
                  <option value="Work">Work</option>
                  <option value="Learning">Learning</option>
                  <option value="Portfolio">Portfolio</option>
                  <option value="Personal">Personal</option>
                </select>
              </div>

              <div className="workspace-field">
                <label htmlFor="proposal-project-priority">Priority</label>
                <select
                  id="proposal-project-priority"
                  value={plan.priority}
                  onChange={(event) =>
                    setPlan((prev) => ({ ...prev, priority: event.target.value }))
                  }
                >
                  <option value="Low">Low</option>
                  <option value="Medium">Medium</option>
                  <option value="High">High</option>
                </select>
              </div>
            </div>

            {plan.description && (
              <p className="planner-proposal-desc">{plan.description}</p>
            )}

            <div className="planner-milestones">
              {plan.milestones.map((milestone) => (
                <section key={milestone.id} className="planner-milestone-card">
                  <h4>{milestone.title}</h4>
                  <div className="planner-task-list">
                    {milestone.tasks.map((task) => (
                      <div key={task.id} className="planner-task-row">
                        <input
                          type="checkbox"
                          checked={task.selected}
                          aria-label={`Include task ${task.title}`}
                          onChange={(event) =>
                            updateTaskField(
                              milestone.id,
                              task.id,
                              "selected",
                              event.target.checked,
                            )
                          }
                        />
                        <input
                          type="text"
                          className="planner-task-title-input"
                          value={task.title}
                          aria-label="Task title"
                          onChange={(event) =>
                            updateTaskField(milestone.id, task.id, "title", event.target.value)
                          }
                        />
                        <select
                          aria-label="Task priority"
                          value={task.priority}
                          onChange={(event) =>
                            updateTaskField(
                              milestone.id,
                              task.id,
                              "priority",
                              event.target.value,
                            )
                          }
                        >
                          <option value="Low">Low</option>
                          <option value="Medium">Medium</option>
                          <option value="High">High</option>
                        </select>
                        <input
                          type="date"
                          aria-label="Suggested due date"
                          value={task.dueDate}
                          onChange={(event) =>
                            updateTaskField(milestone.id, task.id, "dueDate", event.target.value)
                          }
                        />
                        {task.dependsOn && (
                          <span className="planner-dep-badge" title={`Depends on: ${task.dependsOn}`}>
                            After: {task.dependsOn}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </div>

            {confirmSave && (
              <div className="summarizer-confirm-bar" role="region" aria-label="Confirm saving project plan">
                <span>
                  Create project “{plan.projectName}” with {selectedTasks.length}{" "}
                  {selectedTasks.length === 1 ? "task" : "tasks"}?
                </span>
                <div className="summarizer-confirm-actions">
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => void handleConfirmCommit()}
                  >
                    Confirm &amp; Save
                  </button>
                  <button
                    type="button"
                    className="secondary-action"
                    onClick={() => setConfirmSave(false)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            <div className="confirm-dialog-actions">
              <button type="button" className="cancel-button" onClick={onClose}>
                Close
              </button>
              <button
                type="button"
                disabled={isSaving || selectedTasks.length === 0 || !plan.projectName.trim()}
                onClick={() => setConfirmSave(true)}
              >
                Save Project ({selectedTasks.length} Tasks)
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
