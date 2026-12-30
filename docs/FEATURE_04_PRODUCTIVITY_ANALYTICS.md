# Nexora Feature 4 – Productivity Analytics

## Overview

Productivity Analytics provides a dedicated **Analytics** view in Nexora backed by server-side D1 SQL aggregations, giving users real-time visibility into task counts, completion rates, overdue tasks, weekly/monthly activity, daily completion trends, and per-project progress.

## UI Implementation

- **Navigation (`src/App.jsx`)**: Added **Analytics** to `menuItems` with an inline bar-chart SVG icon in `navigationIconPaths`.
- **Analytics Page (`src/AnalyticsPage.jsx`)**:
  - **KPI Summary Cards**: Displays Total Tasks, Completed, Pending, Overdue, and Completion Rate (`%`, or `—` when `totalTasks === 0` so empty workspaces do not show misleading percentages).
  - **Weekly & Monthly Summaries**: Side-by-side summary cards for the last 7 days (`weekly`) and last 30 days (`monthly`) showing tasks created and tasks completed.
  - **Task Completion Trend Chart**: Responsive grouped bar chart comparing daily **Created** vs. **Completed** tasks over the active window (`Weekly` = 7 days, `Monthly` = 30 days), with an empty-activity state when no tasks fall in the window.
  - **Project Progress**: Per-project progress bars showing `completedTasks / totalTasks (progressPercent%)` or `No tasks` for empty projects.
  - **Date-Range Filters**: Optional `From date` and `To date` (`<input type="date">`) with `Clear dates` action and client-side validation when `from > to`.
  - **States**: Loading state, error state with Retry, and empty-workspace state with navigation to Tasks.
- **Styling (`src/App.css`)**: Token-based dark/light and responsive styles (`.analytics-*`).

## Backend & Database

- **Endpoint**: `GET /api/analytics` in `worker/index.js` (authenticated via `requireAuthenticatedUser`, `405` for non-GET).
- **Query Parameters**:
  - `period`: `"weekly"` (default) or `"monthly"` (`400` otherwise).
  - `from` / `to`: Optional `YYYY-MM-DD` date filters validated via `optionalDueDate` (`400` if invalid or if `from > to`).
  - `today`: Optional `YYYY-MM-DD` client reference date (defaults to server UTC date).
- **D1 SQL Aggregation**:
  - Uses parameterized `COUNT`, `SUM(CASE WHEN ...)`, `LEFT JOIN`, and `GROUP BY` queries scoped by `user_id = ?`, leveraging `idx_tasks_user_id` and `idx_tasks_user_due_date`.
  - Does not modify any existing task records or require a new migration.

## Metric Definitions & Accuracy

- **Task Completion Rate**: `totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0`.
- **Overdue Tasks**: Tasks where `completed = 0`, `due_date IS NOT NULL`, and `due_date < today`.
- **Project Progress**: `totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0` per project (`LEFT JOIN` ensures projects with zero tasks are still represented accurately).
- **Date-Range Filtering & Trends**: Date filters (`from` / `to`) scope tasks by `substr(created_at, 1, 10)`. Completion trend counts use `substr(updated_at, 1, 10)` for tasks currently marked `completed = 1` (since the schema does not maintain a separate `completed_at` audit log, no synthetic historical activity is invented).

## Tests Performed

- **`npm test`** (`45` passed, `0` failed):
  - `worker/index.test.js`: Tests `/api/analytics` summary calculations, project progress (including 0-task projects), weekly/monthly summaries, date-range filtering, empty workspace zeroed metrics, `from > to` and `period` validation (`400`), method validation (`405`), unauthenticated rejection (`401`), and cross-user isolation.
- **`npm run lint`**: `oxlint` passed with `0` warnings and `0` errors.
- **`npm run build`**: `vite build` succeeded.

## Known Limitations

- Completion trends rely on `tasks.updated_at` for tasks where `completed = 1`; editing a completed task's title or due date later updates `updated_at` and shifts which day that completion appears under.
- Live browser visual verification in an authenticated session was not executed in this environment.
