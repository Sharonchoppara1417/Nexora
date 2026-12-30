import { useEffect, useRef, useState } from "react";
import { apiRequest } from "./api";
import { toIsoDate } from "./calendarUtils";

function formatShortAxisDate(isoDate) {
  const parts = String(isoDate || "").split("-").map(Number);
  if (parts.length !== 3) return isoDate;
  const date = new Date(parts[0], parts[1] - 1, parts[2]);
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export default function AnalyticsPage({
  tasksCount,
  projectsCount,
  onSessionExpired,
  onGoToTasks,
}) {
  const [todayIso] = useState(() => toIsoDate(new Date()));
  const [period, setPeriod] = useState("weekly");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [data, setData] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [retryNonce, setRetryNonce] = useState(0);

  const requestSeqRef = useRef(0);

  const hasInvalidRange = Boolean(fromDate && toDate && fromDate > toDate);
  const rangeError = hasInvalidRange ? "Start date must be on or before end date." : "";
  const displayError = rangeError || error;

  useEffect(() => {
    if (hasInvalidRange) {
      return undefined;
    }

    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;
    const controller = new AbortController();

    async function loadAnalytics() {
      setIsLoading(true);
      setError("");

      const params = new URLSearchParams();
      params.set("period", period);
      params.set("today", todayIso);
      if (fromDate) params.set("from", fromDate);
      if (toDate) params.set("to", toDate);

      try {
        const result = await apiRequest(`/analytics?${params.toString()}`, {
          signal: controller.signal,
        });
        if (seq !== requestSeqRef.current) return;
        setData(result);
      } catch (err) {
        if (err?.name === "AbortError" || seq !== requestSeqRef.current) return;
        if (err?.status === 401) {
          onSessionExpired?.();
          return;
        }
        setError(err?.message || "Unable to load productivity analytics.");
      } finally {
        if (seq === requestSeqRef.current) {
          setIsLoading(false);
        }
      }
    }

    void loadAnalytics();
    return () => controller.abort();
  }, [period, fromDate, toDate, todayIso, tasksCount, projectsCount, retryNonce, hasInvalidRange, onSessionExpired]);

  const summary = data?.summary || {
    totalTasks: 0,
    completedTasks: 0,
    pendingTasks: 0,
    overdueTasks: 0,
    completionRate: 0,
  };
  const weekly = data?.periodSummaries?.weekly || { created: 0, completed: 0 };
  const monthly = data?.periodSummaries?.monthly || { created: 0, completed: 0 };
  const projectProgress = data?.projectProgress || [];
  const trends = data?.trends || [];

  const maxTrendValue = trends.reduce(
    (max, item) => Math.max(max, item.created, item.completed),
    0,
  );
  const hasTrendActivity = maxTrendValue > 0;
  const hasFilters = Boolean(fromDate || toDate);

  return (
    <section className="panel page-panel analytics-page">
      <div className="page-section-heading calendar-header-row">
        <div>
          <h2>Productivity Analytics</h2>
          <p>Track task completion, deadlines, and project progress from your saved workspace.</p>
        </div>
        <div className="calendar-view-switcher" role="group" aria-label="Trend period">
          {[
            { key: "weekly", label: "Weekly" },
            { key: "monthly", label: "Monthly" },
          ].map((option) => (
            <button
              key={option.key}
              type="button"
              className={period === option.key ? "active" : ""}
              aria-pressed={period === option.key}
              onClick={() => setPeriod(option.key)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      <form
        className="analytics-filters"
        onSubmit={(event) => event.preventDefault()}
        aria-label="Analytics date range"
      >
        <div className="workspace-field">
          <label htmlFor="analytics-from-date">From date</label>
          <input
            id="analytics-from-date"
            type="date"
            value={fromDate}
            onChange={(event) => setFromDate(event.target.value)}
          />
        </div>
        <div className="workspace-field">
          <label htmlFor="analytics-to-date">To date</label>
          <input
            id="analytics-to-date"
            type="date"
            value={toDate}
            onChange={(event) => setToDate(event.target.value)}
          />
        </div>
        {hasFilters && (
          <div className="analytics-filter-actions">
            <button
              type="button"
              className="secondary-action"
              onClick={() => {
                setFromDate("");
                setToDate("");
              }}
            >
              Clear dates
            </button>
          </div>
        )}
      </form>

      {displayError ? (
        <div className="calendar-state-card" role="alert">
          <h3>Unable to load analytics</h3>
          <p>{displayError}</p>
          {!hasInvalidRange && (
            <button type="button" onClick={() => setRetryNonce((n) => n + 1)}>
              Retry
            </button>
          )}
        </div>
      ) : isLoading && !data ? (
        <div className="calendar-state-card" role="status">
          <p>Calculating productivity metrics…</p>
        </div>
      ) : summary.totalTasks === 0 && projectProgress.length === 0 ? (
        <div className="calendar-empty-state">
          <h3>No task data yet</h3>
          <p>
            {hasFilters
              ? "No tasks match the selected date range. Clear or widen the date filter to see workspace metrics."
              : "Create a project and add tasks to start tracking completion rates and productivity trends."}
          </p>
          {!hasFilters && (
            <button type="button" onClick={onGoToTasks}>
              Go to Tasks
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="analytics-kpi-grid" role="region" aria-label="Task metrics">
            <article className="analytics-kpi-card">
              <span className="analytics-kpi-label">Total Tasks</span>
              <strong className="analytics-kpi-value">{summary.totalTasks}</strong>
            </article>
            <article className="analytics-kpi-card completed">
              <span className="analytics-kpi-label">Completed</span>
              <strong className="analytics-kpi-value">{summary.completedTasks}</strong>
            </article>
            <article className="analytics-kpi-card">
              <span className="analytics-kpi-label">Pending</span>
              <strong className="analytics-kpi-value">{summary.pendingTasks}</strong>
            </article>
            <article className="analytics-kpi-card overdue">
              <span className="analytics-kpi-label">Overdue</span>
              <strong className="analytics-kpi-value">{summary.overdueTasks}</strong>
            </article>
            <article className="analytics-kpi-card accent">
              <span className="analytics-kpi-label">Completion Rate</span>
              <strong className="analytics-kpi-value">
                {summary.totalTasks > 0 ? `${summary.completionRate}%` : "—"}
              </strong>
            </article>
          </div>

          <div className="analytics-period-grid">
            <section className="analytics-card" aria-label="Weekly summary">
              <div className="analytics-card-header">
                <h3>Weekly Summary</h3>
                <span className="analytics-period-badge">Last 7 days</span>
              </div>
              <div className="analytics-period-stats">
                <div>
                  <span>Tasks Created</span>
                  <strong>{weekly.created}</strong>
                </div>
                <div>
                  <span>Tasks Completed</span>
                  <strong>{weekly.completed}</strong>
                </div>
              </div>
            </section>

            <section className="analytics-card" aria-label="Monthly summary">
              <div className="analytics-card-header">
                <h3>Monthly Summary</h3>
                <span className="analytics-period-badge">Last 30 days</span>
              </div>
              <div className="analytics-period-stats">
                <div>
                  <span>Tasks Created</span>
                  <strong>{monthly.created}</strong>
                </div>
                <div>
                  <span>Tasks Completed</span>
                  <strong>{monthly.completed}</strong>
                </div>
              </div>
            </section>
          </div>

          <section className="analytics-card" aria-label="Task completion trend">
            <div className="analytics-card-header">
              <div>
                <h3>Task Completion Trend</h3>
                <p className="analytics-card-subtitle">
                  Daily tasks created vs. completed ({period === "weekly" ? "7-day" : "30-day"} window)
                </p>
              </div>
              <div className="analytics-legend" aria-hidden="true">
                <span className="analytics-legend-item">
                  <span className="analytics-dot created" /> Created
                </span>
                <span className="analytics-legend-item">
                  <span className="analytics-dot completed" /> Completed
                </span>
              </div>
            </div>

            {!hasTrendActivity ? (
              <div className="calendar-empty-state">
                <p>No task creation or completion activity recorded in this window.</p>
              </div>
            ) : (
              <div className="analytics-chart" role="img" aria-label="Bar chart of tasks created and completed by day">
                {trends.map((point, index) => {
                  const createdHeight = Math.round((point.created / maxTrendValue) * 100);
                  const completedHeight = Math.round((point.completed / maxTrendValue) * 100);
                  const showLabel =
                    trends.length <= 10 ||
                    index === 0 ||
                    index === trends.length - 1 ||
                    index % 5 === 0;

                  return (
                    <div
                      key={point.date}
                      className="analytics-chart-col"
                      title={`${point.date}: ${point.created} created, ${point.completed} completed`}
                    >
                      <div className="analytics-chart-bars">
                        <span
                          className="analytics-bar created"
                          style={{ height: `${createdHeight}%` }}
                        />
                        <span
                          className="analytics-bar completed"
                          style={{ height: `${completedHeight}%` }}
                        />
                      </div>
                      <span className="analytics-chart-label">
                        {showLabel ? formatShortAxisDate(point.date) : ""}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="analytics-card" aria-label="Project progress">
            <div className="analytics-card-header">
              <div>
                <h3>Project Progress</h3>
                <p className="analytics-card-subtitle">
                  Calculated as completed tasks divided by total tasks per project
                </p>
              </div>
            </div>

            {projectProgress.length === 0 ? (
              <div className="calendar-empty-state">
                <p>No projects in your workspace yet.</p>
              </div>
            ) : (
              <div className="analytics-project-list" role="list">
                {projectProgress.map((project) => (
                  <div key={project.id} className="analytics-project-row" role="listitem">
                    <div className="analytics-project-top">
                      <div>
                        <strong>{project.name}</strong>
                        <small>
                          {project.category} · {project.priority} Priority
                        </small>
                      </div>
                      <span className="analytics-project-numbers">
                        {project.totalTasks === 0
                          ? "No tasks"
                          : `${project.completedTasks} / ${project.totalTasks} (${project.progressPercent}%)`}
                      </span>
                    </div>
                    <div
                      className="analytics-progress-track"
                      role="progressbar"
                      aria-valuenow={project.progressPercent}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label={`${project.name} progress`}
                    >
                      <div
                        className="analytics-progress-fill"
                        style={{ width: `${project.progressPercent}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </section>
  );
}
