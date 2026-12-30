# Nexora Feature 2 – Calendar & Deadline Management

## Overview

Calendar & Deadline Management adds a dedicated **Calendar** view and optional task due dates (`dueDate` in `YYYY-MM-DD` format) across Nexora, allowing users to schedule deadlines, monitor overdue and upcoming work, and manage tasks across Month, Week, and Day views.

## Functionality Implemented

- **Calendar Navigation (`src/App.jsx`)**: Added **Calendar** to the primary sidebar navigation with an inline SVG icon.
- **Month, Week, and Day Views (`src/CalendarPage.jsx`, `src/calendarUtils.js`)**:
  - **Month view**: 42-cell calendar grid (`getMonthGridDays`) displaying up to 3 task pills per day with a `+N more` drill-down into Day view, plus quick `+` scheduling on any day cell.
  - **Week view**: 7-column Sunday–Saturday schedule (`getWeekDays`) with task cards and quick scheduling per day.
  - **Day view**: Focused daily agenda with completion checkboxes, project tags, status badges, and inline **Edit** actions.
- **Deadline Status Indicators**:
  - **Overdue**: `dueDate < today` and not completed (error surface/text tokens).
  - **Due Today**: `dueDate === today` and not completed (warning surface/text tokens).
  - **Upcoming**: `dueDate > today` and not completed (info surface/text tokens).
  - **Completed**: `completed === true` (success surface/text tokens + strikethrough).
- **Date Navigation**: Previous / Today / Next controls step by month, week, or day depending on the active view.
- **Task Detail & Deadline Modal**: Clicking any scheduled or unscheduled task opens an accessible modal (`role="dialog"`, `aria-modal="true"`, `Escape` to close) to edit the task title, project, due date (including clearing the deadline), or completion state. Users can also create new scheduled tasks directly from the Calendar.
- **Tasks Page Integration (`src/App.jsx`)**: Added an optional `Due date` (`<input type="date">`) field to the existing task creation form and due-date status badges on task rows.
- **States & Themes**: Includes loading, error (with Retry), and empty states, plus dark/light theme support and responsive mobile layouts in `src/App.css`.

## Data & Database Changes

- **Additive Migration (`migrations/0003_task_deadlines.sql`)**:
  - `ALTER TABLE tasks ADD COLUMN due_date TEXT;`
  - `CREATE INDEX IF NOT EXISTS idx_tasks_user_due_date ON tasks(user_id, due_date);`
- Existing tasks without a `due_date` remain valid and are returned with `dueDate: null`, appearing in the Calendar's **Unscheduled Tasks** section so users can assign deadlines without duplicating records.

## API Changes (`worker/index.js`)

- **`optionalDueDate()` validation**: Accepts `null`, `undefined`, or `""` (stored as `NULL`), or a strict `YYYY-MM-DD` calendar date verified via `Date.UTC` round-trip (rejects invalid formats and impossible dates such as `2026-02-30` with `400 Bad Request`).
- **`GET /api/workspace` & `GET /api/tasks`**: Return `dueDate` on every task object. `GET /api/tasks` also supports optional `?from=YYYY-MM-DD&to=YYYY-MM-DD` filtering.
- **`POST /api/tasks` & `PUT /api/tasks/:id`**: Accept and persist `dueDate` using parameterized D1 queries scoped by `user_id`.
- **`GET /api/search`**: Includes `dueDate` in returned task results.

## Tests Performed

- **`npm test`** (`40` passed, `0` failed):
  - `src/calendar.test.js`: Tests `getMonthGridDays`, `getWeekDays`, `addDays`, `addMonths` (including month-end clamping), `getTaskDeadlineStatus`, and `formatCalendarHeading`.
  - `worker/index.test.js`: Tests creating tasks with/without `dueDate`, rescheduling and clearing deadlines, date format and calendar-date validation, `?from=&to=` range filtering, user isolation, and existing workspace/task/auth/QAssist/Global Search suites.
- **`npm run lint`**: `oxlint` passed with `0` warnings and `0` errors across `24` files.
- **`npm run build`**: `vite build` succeeded (`181` modules transformed).

## Known Limitations

- Production D1 has not been migrated or deployed in this step; `migrations/0003_task_deadlines.sql` must be applied to the target D1 database when ready to release.
- Live browser interaction in an authenticated session was not executed in this environment.
