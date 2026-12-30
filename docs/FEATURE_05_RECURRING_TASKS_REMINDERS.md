# Nexora Feature 5 – Recurring Tasks & Reminders

## Architecture & Scheduling Evaluation

Inspection of `wrangler.jsonc` confirmed that Nexora runs as a Cloudflare Worker with D1 (`DB`) and static `ASSETS`, with no production Cron Triggers (`triggers.crons`) or external email/push notification providers configured.

- **Evaluated Options**:
  1. **Cloudflare Cron Triggers (`scheduled()` handler)**: Useful for background batch notifications once an external delivery provider (email/push) is approved, but unnecessary and disallowed for unapproved production scheduling activation.
  2. **Idempotent On-Demand Materialization + In-App Reminders (Selected)**: When an authenticated user loads their workspace (`GET /api/workspace`) or creates/resumes a recurrence, the Worker materializes upcoming occurrences for active rules up to a 30-day horizon using `INSERT OR IGNORE` backed by a D1 `UNIQUE` partial index. Reminders are stored in D1 with timezone-accurate UTC `remind_at` timestamps and surfaced in-app via `/api/reminders` and the header **Reminders** modal.
- This approach requires zero external notification providers, zero unapproved production Cron Triggers, and guarantees no duplicate occurrences or reminders.

## Database Changes (`migrations/0005_recurring_reminders.sql`)

- **`user_settings`**: Added `timezone TEXT NOT NULL DEFAULT 'UTC'`.
- **`task_recurrences`**: Stores `template_task_id` (unique), `frequency` (`daily`, `weekly`, `monthly`), `interval_count` (`1..365`), `start_date`, `end_date`, and `status` (`active`, `paused`, `stopped`), scoped by `user_id`.
- **`tasks`**: Added `recurrence_id`, `occurrence_date`, and `is_skipped` (`0`/`1`), plus `UNIQUE` partial index `idx_tasks_recurrence_occurrence` on `(recurrence_id, occurrence_date)` to prevent duplicate occurrences at the database level.
- **`task_reminders`**: Stores `task_id` (unique, preventing duplicate reminders), `offset_minutes` (`0..43200`), `remind_at` (UTC ISO), `status` (`pending`, `dismissed`, `handled`), and `handled_at`, indexed by `(user_id, status, remind_at)`.

## Part A: Recurring Tasks

- **Recurrence Rules (`worker/recurrence.js`, `worker/index.js`)**:
  - Supports `daily`, `weekly`, and `monthly` frequencies with custom intervals (`1..365`), `startDate`, and optional `endDate`.
  - Monthly recurrence preserves the original anchor day of month (e.g., `2026-01-31` -> `2026-02-28` -> `2026-03-31`, or `2024-02-29` in leap years).
  - Original template task and recurrence settings are preserved; completed and skipped (`isSkipped: true`) occurrences remain in `tasks` and are never regenerated.
  - Users can **Pause**, **Resume**, or **Stop** recurrences via `PUT /api/recurrences/:id` or inline buttons on the **Tasks** page.

## Part B: In-App Reminders

- **Timezone-Aware Scheduling**: `computeRemindAtIso(dueDate, offsetMinutes, timeZone)` converts `dueDate` at `09:00` in the user's configured IANA timezone (`Settings` -> **Timezone**) to UTC ISO using `Intl.DateTimeFormat`, then subtracts `offsetMinutes`.
- **Automatic Recalculation**: Changing a task's `dueDate` or updating `timezone` in `PUT /api/settings` automatically recalculates `remind_at` for pending reminders.
- **In-App Reminders UI (`src/RemindersModal.jsx`, `src/App.jsx`)**:
  - Header **Reminders** button shows the active count badge and highlights overdue reminders.
  - Modal groups **Overdue**, **Upcoming**, and **Handled / Dismissed** reminders with **Handled** and **Dismiss** controls (`PUT /api/reminders/:id`).

## Tests Performed

- **`npm test`** (`51` passed, `0` failed):
  - `worker/recurrence.test.js`: Tests daily/weekly/monthly intervals, month-end anchor preservation, leap-year Feb 29, `endDate` limits, timezone-aware `computeRemindAtIso` (`UTC`, `Asia/Kolkata`, `America/New_York`), and `isValidTimeZone`/`todayInTimeZone`.
  - `worker/index.test.js`: Tests idempotent recurrence generation (no duplicates), completed/skipped occurrence preservation, pause/resume/stop lifecycle, reminder timezone calculation, duplicate reminder prevention, dismiss/handled transitions, and strict cross-user isolation.
- **`npm run lint`**: `oxlint` passed with `0` warnings and `0` errors.
- **`npm run build`**: `vite build` succeeded.

## Known Limitations

- Reminders are delivered in-app only; email/push notifications and Cloudflare Cron Triggers are intentionally not enabled without explicit production approval.
- Production D1 has not been migrated or deployed (`migrations/0005_recurring_reminders.sql` must be applied when releasing).
