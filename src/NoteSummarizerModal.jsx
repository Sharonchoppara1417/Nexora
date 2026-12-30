import { useEffect, useRef, useState } from "react";
import { apiRequest } from "./api";

function formatSummaryMarkdown(noteTitle, summary) {
  const sections = [`# Summary: ${noteTitle}`];
  if (summary.shortSummary) {
    sections.push(`## Short Summary\n${summary.shortSummary}`);
  }
  if (summary.detailedSummary) {
    sections.push(`## Detailed Summary\n${summary.detailedSummary}`);
  }
  if (summary.importantPoints?.length) {
    sections.push(
      `## Important Points\n${summary.importantPoints.map((item) => `- ${item}`).join("\n")}`,
    );
  }
  if (summary.actionItems?.length) {
    sections.push(
      `## Action Items\n${summary.actionItems.map((item) => `- [ ] ${item}`).join("\n")}`,
    );
  }
  if (summary.suggestedNextSteps?.length) {
    sections.push(
      `## Suggested Next Steps (AI)\n${summary.suggestedNextSteps.map((item) => `- ${item}`).join("\n")}`,
    );
  }
  return sections.join("\n\n");
}

export default function NoteSummarizerModal({
  note,
  projects,
  isSaving,
  onClose,
  onCreateNote,
  onCreateTasks,
  onShowToast,
  onSessionExpired,
}) {
  const [summary, setSummary] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [retryNonce, setRetryNonce] = useState(0);
  const [selectedActions, setSelectedActions] = useState({});
  const [targetProjectId, setTargetProjectId] = useState(projects[0]?.id || "");
  const [confirmSaveNote, setConfirmSaveNote] = useState(false);
  const [confirmCreateTasks, setConfirmCreateTasks] = useState(false);

  const closeBtnRef = useRef(null);
  const previousFocusRef = useRef(null);

  useEffect(() => {
    previousFocusRef.current = document.activeElement;
    const timer = setTimeout(() => {
      closeBtnRef.current?.focus();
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

  useEffect(() => {
    const controller = new AbortController();

    async function runSummarize() {
      setIsLoading(true);
      setError("");
      setSummary(null);
      setConfirmSaveNote(false);
      setConfirmCreateTasks(false);

      try {
        const result = await apiRequest(`/notes/${note.id}/summarize`, {
          method: "POST",
          signal: controller.signal,
        });
        setSummary(result);
        const initialSelected = {};
        (result.actionItems || []).forEach((item, idx) => {
          initialSelected[idx] = true;
        });
        setSelectedActions(initialSelected);
      } catch (err) {
        if (err?.name === "AbortError") return;
        if (err?.status === 401) {
          onSessionExpired?.();
          onClose();
          return;
        }
        setError(err?.message || "Unable to summarize this note.");
      } finally {
        setIsLoading(false);
      }
    }

    void runSummarize();
    return () => controller.abort();
  }, [note.id, retryNonce, onClose, onSessionExpired]);

  async function handleCopy() {
    if (!summary) return;
    const text = formatSummaryMarkdown(note.title, summary);
    try {
      await navigator.clipboard.writeText(text);
      onShowToast?.("Summary copied to clipboard.", "success");
    } catch {
      onShowToast?.("Unable to copy to clipboard.", "error");
    }
  }

  async function handleConfirmSaveAsNote() {
    if (!summary) return;
    const ok = await onCreateNote({
      title: `Summary: ${note.title}`.slice(0, 240),
      category: note.category || "Personal",
      date: "Today",
      color: note.color || "blue",
      content: formatSummaryMarkdown(note.title, summary),
    });
    if (ok) {
      setConfirmSaveNote(false);
    }
  }

  const chosenActionItems = (summary?.actionItems || []).filter(
    (_item, idx) => Boolean(selectedActions[idx]),
  );

  async function handleConfirmCreateTasks() {
    if (!targetProjectId || chosenActionItems.length === 0) return;
    const ok = await onCreateTasks(
      chosenActionItems.map((title) => ({
        title: title.slice(0, 240),
        projectId: Number(targetProjectId),
      })),
    );
    if (ok) {
      setConfirmCreateTasks(false);
    }
  }

  return (
    <div className="confirm-dialog-overlay" onClick={onClose} role="presentation">
      <section
        className="confirm-dialog summarizer-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="summarizer-modal-title"
        tabIndex="-1"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="calendar-modal-header">
          <div>
            <h2 id="summarizer-modal-title">AI Note Summarizer</h2>
            <p className="reminders-timezone-note">Source note: {note.title}</p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="calendar-modal-close"
            onClick={onClose}
            aria-label="Close summarizer"
          >
            ×
          </button>
        </div>

        {isLoading ? (
          <div className="calendar-state-card" role="status">
            <p>Generating grounded summary from your note…</p>
          </div>
        ) : error ? (
          <div className="calendar-state-card" role="alert">
            <h3>Unable to summarize note</h3>
            <p>{error}</p>
            <button type="button" onClick={() => setRetryNonce((n) => n + 1)}>
              Retry
            </button>
          </div>
        ) : summary ? (
          <div className="summarizer-sections">
            {summary.truncated && (
              <p className="summarizer-notice" role="status">
                Long note was truncated to fit AI context limits.
              </p>
            )}

            <section className="summarizer-card">
              <div className="summarizer-card-header">
                <h3>Short Summary</h3>
                <span className="summarizer-badge">Extracted</span>
              </div>
              <p>{summary.shortSummary}</p>
            </section>

            <section className="summarizer-card">
              <div className="summarizer-card-header">
                <h3>Detailed Summary</h3>
                <span className="summarizer-badge">Extracted</span>
              </div>
              <p>{summary.detailedSummary}</p>
            </section>

            <section className="summarizer-card">
              <div className="summarizer-card-header">
                <h3>Important Points</h3>
                <span className="summarizer-badge">From Note</span>
              </div>
              {summary.importantPoints.length === 0 ? (
                <p className="summarizer-empty">No key points extracted.</p>
              ) : (
                <ul className="summarizer-list">
                  {summary.importantPoints.map((point, idx) => (
                    <li key={`pt-${idx}`}>{point}</li>
                  ))}
                </ul>
              )}
            </section>

            <section className="summarizer-card">
              <div className="summarizer-card-header">
                <h3>Action Items</h3>
                <span className="summarizer-badge">From Note</span>
              </div>
              {summary.actionItems.length === 0 ? (
                <p className="summarizer-empty">No action items found in this note.</p>
              ) : (
                <>
                  <div className="summarizer-checklist">
                    {summary.actionItems.map((item, idx) => (
                      <label key={`act-${idx}`} className="summarizer-check-row">
                        <input
                          type="checkbox"
                          checked={Boolean(selectedActions[idx])}
                          onChange={(event) =>
                            setSelectedActions((prev) => ({
                              ...prev,
                              [idx]: event.target.checked,
                            }))
                          }
                        />
                        <span>{item}</span>
                      </label>
                    ))}
                  </div>

                  {projects.length > 0 && (
                    <div className="summarizer-task-controls">
                      <select
                        aria-label="Target project for tasks"
                        value={targetProjectId}
                        onChange={(event) => setTargetProjectId(event.target.value)}
                      >
                        {projects.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="secondary-action"
                        disabled={isSaving || chosenActionItems.length === 0}
                        onClick={() => setConfirmCreateTasks(true)}
                      >
                        Convert {chosenActionItems.length} to Tasks
                      </button>
                    </div>
                  )}

                  {confirmCreateTasks && (
                    <div className="summarizer-confirm-bar" role="region" aria-label="Confirm task creation">
                      <span>
                        Create {chosenActionItems.length}{" "}
                        {chosenActionItems.length === 1 ? "task" : "tasks"}?
                      </span>
                      <div className="summarizer-confirm-actions">
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => void handleConfirmCreateTasks()}
                        >
                          Confirm Create
                        </button>
                        <button
                          type="button"
                          className="secondary-action"
                          onClick={() => setConfirmCreateTasks(false)}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </section>

            <section className="summarizer-card">
              <div className="summarizer-card-header">
                <h3>Suggested Next Steps</h3>
                <span className="summarizer-badge ai">AI Suggestion</span>
              </div>
              {summary.suggestedNextSteps.length === 0 ? (
                <p className="summarizer-empty">No additional suggestions.</p>
              ) : (
                <ul className="summarizer-list">
                  {summary.suggestedNextSteps.map((step, idx) => (
                    <li key={`step-${idx}`}>{step}</li>
                  ))}
                </ul>
              )}
            </section>

            {confirmSaveNote && (
              <div className="summarizer-confirm-bar" role="region" aria-label="Confirm save as new note">
                <span>Save as a new note without modifying the original?</span>
                <div className="summarizer-confirm-actions">
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => void handleConfirmSaveAsNote()}
                  >
                    Confirm Save Note
                  </button>
                  <button
                    type="button"
                    className="secondary-action"
                    onClick={() => setConfirmSaveNote(false)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            <div className="confirm-dialog-actions">
              <button
                type="button"
                className="secondary-action"
                onClick={() => void handleCopy()}
              >
                Copy Summary
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => setConfirmSaveNote(true)}
              >
                Save as New Note
              </button>
              <button type="button" className="cancel-button" onClick={onClose}>
                Close
              </button>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
