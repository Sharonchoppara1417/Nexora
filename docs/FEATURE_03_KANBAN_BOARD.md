# Nexora Feature 3 – Kanban Board

## Overview

The Kanban Board adds a three-column workflow view (**To Do**, **In Progress**, **Done**) to Nexora, allowing users to organize tasks by stage, drag-and-drop cards between columns, filter by project and priority, and edit task details.

## UI Implementation

- **Navigation (`src/App.jsx`)**: Added **Kanban** to `menuItems` with an inline SVG icon in `navigationIconPaths`.
- **Kanban Board (`src/KanbanPage.jsx`, `src/kanbanUtils.js`)**:
  - **Three Columns**: `To Do`, `In Progress`, and `Done` with per-column task counts, empty-column states, and quick `+` task creation pre-filled with that column's status.
  - **Drag-and-Drop + Accessible Move Control**: Cards use native HTML5 drag-and-drop (`draggable`, `onDragStart`, `onDragOver`, `onDrop`, `onDragEnd`) with drop-target highlighting, plus an inline `<select>` on each card for keyboard and touch accessibility.
  - **Card Indicators**: Each card displays its title, project name, priority badge (`High`, `Medium`, `Low`), and due-date badge (`overdue`, `today`, `upcoming`, `completed` via `calendarUtils`).
  - **Filters**: Project and Priority filter dropdowns above the board.
  - **Task Detail Modal**: Clicking any task title opens an accessible modal (`role="dialog"`, `aria-modal="true"`, `Escape` to close) to edit title, project, column/status, priority, and due date.
  - **Loading & Error States**: Displays loading status during workspace fetch and an error card with Retry on backend failures.
- **Styling (`src/App.css`)**: Styled with existing design tokens for dark and light themes; collapses to a single-column stacked layout on screens `<= 900px`.

## Backend & Database Changes

- **Additive Migration (`migrations/0004_task_kanban.sql`)**:
  - `ALTER TABLE tasks ADD COLUMN status TEXT NOT NULL DEFAULT 'To Do' CHECK (status IN ('To Do', 'In Progress', 'Done'));`
  - `ALTER TABLE tasks ADD COLUMN priority TEXT NOT NULL DEFAULT 'Medium' CHECK (priority IN ('Low', 'Medium', 'High'));`
  - `UPDATE tasks SET status = 'Done' WHERE completed = 1;` so existing completed tasks automatically appear in **Done**.
  - `CREATE INDEX IF NOT EXISTS idx_tasks_user_status ON tasks(user_id, status);`
- **Worker API (`worker/index.js`)**:
  - Added `validateTaskStatus` (`To Do`, `In Progress`, `Done`) and `validateTaskPriority` (`Low`, `Medium`, `High`).
  - Synchronized `status` and `completed`: moving a task to `Done` sets `completed = true`; moving it to `To Do` or `In Progress` sets `completed = false`; toggling `completed` via existing Tasks/Dashboard/Calendar checkboxes updates `status` accordingly without breaking existing flows.
  - All queries remain parameterized and scoped by `user_id`.

## Tests Performed

- **`npm test`** (`44` passed, `0` failed):
  - `src/kanban.test.js`: Tests `normalizeTaskStatus`, `normalizeTaskPriority`, and `groupTasksByStatus` (column grouping, empty columns, project and priority filters).
  - `worker/index.test.js`: Tests Kanban task creation defaults, column transitions (`To Do` -> `In Progress` -> `Done` -> `To Do`), `completed` synchronization, workspace persistence, invalid status/priority rejection (`400`), unauthenticated rejection (`401`), and cross-user isolation (`404`).
- **`npm run lint`**: `oxlint` passed with `0` warnings and `0` errors across `27` files.
- **`npm run build`**: `vite build` succeeded (`183` modules transformed).

## Known Limitations

- Production D1 has not been migrated or deployed; `migrations/0004_task_kanban.sql` must be applied to the target D1 database before production use.
- Live browser drag-and-drop interaction in an authenticated session was not executed in this environment.
