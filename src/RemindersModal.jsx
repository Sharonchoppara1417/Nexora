import { useEffect, useRef } from "react";
import { formatShortDate } from "./calendarUtils";

function formatReminderTime(isoString, timeZone) {
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: timeZone || "UTC",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(isoString));
  } catch {
    return isoString;
  }
}

export default function RemindersModal({
  reminders,
  timeZone,
  isSaving,
  onClose,
  onUpdateReminderStatus,
}) {
  const closeButtonRef = useRef(null);
  const previousFocusRef = useRef(null);

  useEffect(() => {
    previousFocusRef.current = document.activeElement;
    const timer = setTimeout(() => {
      closeButtonRef.current?.focus();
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

  const overdue = reminders.filter((item) => item.isOverdue);
  const upcoming = reminders.filter((item) => item.isUpcoming);
  const resolved = reminders.filter((item) => item.status !== "pending");

  return (
    <div
      className="confirm-dialog-overlay"
      onClick={onClose}
      role="presentation"
    >
      <section
        className="confirm-dialog reminders-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="reminders-modal-title"
        tabIndex="-1"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="calendar-modal-header">
          <div>
            <h2 id="reminders-modal-title">Deadline Reminders</h2>
            <p className="reminders-timezone-note">Timezone: {timeZone || "UTC"}</p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            className="calendar-modal-close"
            onClick={onClose}
            aria-label="Close reminders"
          >
            ×
          </button>
        </div>

        {reminders.length === 0 ? (
          <div className="calendar-empty-state">
            <p>No task reminders scheduled yet. Set a due date and reminder timing on any task.</p>
          </div>
        ) : (
          <div className="reminders-sections">
            {overdue.length > 0 && (
              <section className="reminders-group" aria-label="Overdue reminders">
                <h3 className="reminders-group-title overdue">
                  Overdue ({overdue.length})
                </h3>
                <div className="reminders-list" role="list">
                  {overdue.map((item) => (
                    <div key={item.id} className="reminder-row overdue" role="listitem">
                      <div className="reminder-row-copy">
                        <strong>{item.taskTitle}</strong>
                        <small>
                          {item.project} · Due {formatShortDate(item.dueDate)} ·{" "}
                          {formatReminderTime(item.remindAt, timeZone)}
                        </small>
                      </div>
                      <div className="reminder-row-actions">
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => void onUpdateReminderStatus(item.id, "handled")}
                        >
                          Handled
                        </button>
                        <button
                          type="button"
                          className="secondary-action"
                          disabled={isSaving}
                          onClick={() => void onUpdateReminderStatus(item.id, "dismissed")}
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {upcoming.length > 0 && (
              <section className="reminders-group" aria-label="Upcoming reminders">
                <h3 className="reminders-group-title">
                  Upcoming ({upcoming.length})
                </h3>
                <div className="reminders-list" role="list">
                  {upcoming.map((item) => (
                    <div key={item.id} className="reminder-row" role="listitem">
                      <div className="reminder-row-copy">
                        <strong>{item.taskTitle}</strong>
                        <small>
                          {item.project} · Due {formatShortDate(item.dueDate)} ·{" "}
                          {formatReminderTime(item.remindAt, timeZone)}
                        </small>
                      </div>
                      <div className="reminder-row-actions">
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => void onUpdateReminderStatus(item.id, "handled")}
                        >
                          Handled
                        </button>
                        <button
                          type="button"
                          className="secondary-action"
                          disabled={isSaving}
                          onClick={() => void onUpdateReminderStatus(item.id, "dismissed")}
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {resolved.length > 0 && (
              <section className="reminders-group" aria-label="Handled and dismissed reminders">
                <h3 className="reminders-group-title muted">
                  Handled / Dismissed ({resolved.length})
                </h3>
                <div className="reminders-list" role="list">
                  {resolved.map((item) => (
                    <div key={item.id} className="reminder-row resolved" role="listitem">
                      <div className="reminder-row-copy">
                        <strong>{item.taskTitle}</strong>
                        <small>
                          {item.status === "handled" ? "Handled" : "Dismissed"} ·{" "}
                          {formatShortDate(item.dueDate)}
                        </small>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
