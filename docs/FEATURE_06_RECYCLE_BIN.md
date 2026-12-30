# Nexora Feature 6 – Recycle Bin & Restore

## Overview

The Recycle Bin provides safe soft deletion and restoration across **Notes**, **Projects**, **Tasks**, **Areas**, and **Resources**, preventing accidental data loss while enforcing strict user-specific ownership.

## Database Changes (`migrations/0006_recycle_bin.sql`)

- Added nullable `deleted_at TEXT` column to `notes`, `projects`, `tasks`, `areas`, and `resources`.
- Added composite indexes `idx_*_user_deleted_at` on `(user_id, deleted_at)` for all five tables.

## Backend Behavior (`worker/index.js`)

- **Soft Deletion**:
  - `DELETE /api/notes/:id`, `DELETE /api/projects/:id`, `DELETE /api/tasks/:id`, `DELETE /api/areas/:id`, and `DELETE /api/resources/:id` now set `deleted_at` to the current UTC timestamp instead of removing rows.
  - Deleting a **Project** atomically soft-deletes its non-deleted **Tasks** using the same `deleted_at` timestamp in `db.batch(...)`.
  - Soft-deleted items are excluded from `/api/workspace`, `/api/search`, `/api/analytics`, `/api/reminders`, `/api/recurrences`, and `PUT` endpoints (`404` if targeted while deleted).
  - Preserved permanent deletion: `POST /api/workspace/reset` still clears user workspace tables when explicitly resetting the workspace.
- **Recycle Bin Endpoints**:
  - `GET /api/recycle-bin`: Lists all soft-deleted items for the authenticated user sorted by `deletedAt DESC` with `type`, `module`, `title`, `category`, and `deletedAt`.
  - `POST /api/recycle-bin/restore`: Restores `{ type, id }` (`deleted_at = NULL`).
    - Restoring a **Project** also restores tasks that were soft-deleted with that project (matching `deleted_at`), leaving individually pre-deleted tasks in the Recycle Bin.
    - Restoring a **Task** whose parent project is still deleted returns `400 Bad Request` prompting the user to restore the parent project first.
  - `DELETE /api/recycle-bin/:type/:id`: Permanently deletes a single soft-deleted item (`deleted_at IS NOT NULL`).
  - `DELETE /api/recycle-bin`: Permanently deletes all soft-deleted items for the user in `db.batch(...)` without touching active records.

## UI Implementation (`src/RecycleBinPage.jsx`, `src/App.jsx`, `src/App.css`)

- Added **Recycle Bin** to the primary sidebar navigation.
- Displays each deleted item's name/title, module badge, category, and deletion timestamp formatted in the user's timezone.
- Provides **Restore**, **Delete Permanently** (with confirmation dialog), and **Empty Recycle Bin** (with confirmation dialog) actions, plus loading, empty, and error/retry states.
- Added a **Delete** button on individual tasks in the Tasks page to move tasks to the Recycle Bin.

## Tests Performed

- **`npm test`** (`52` passed, `0` failed):
  - `worker/index.test.js`: Tests soft deletion across all 5 modules, duplicate delete `404`, exclusion from `/workspace` and `/search`, blocked restore of orphaned task while parent project is deleted, cascading project + task restore, single permanent delete, empty Recycle Bin preserving active items, and cross-user isolation.
- **`npm run lint`**: `oxlint` passed with `0` warnings and `0` errors.
- **`npm run build`**: `vite build` succeeded.

## Known Limitations

- Automatic time-based purging (retention policy) is intentionally not enabled in this initial implementation; items remain in the Recycle Bin until restored or explicitly permanently deleted.
- Production D1 has not been migrated or deployed (`migrations/0006_recycle_bin.sql` must be applied when releasing).
