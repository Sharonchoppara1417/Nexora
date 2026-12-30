# Nexora Feature 8 – Ask My Workspace AI

## Overview

Feature 8 upgrades QAssist into a grounded **Ask My Workspace AI** assistant while preserving all existing QAssist conversation, history, rename, delete, and Gemini configuration functionality.

## AI Context Retrieval Architecture (`worker/qassist.js`, `worker/index.js`)

1. **Authentication & Ownership**: `POST /api/chat` runs behind `requireAuthenticatedUser(request, db)` and verifies ownership of any `conversationId` before loading history.
2. **Permitted Record Retrieval**: `selectWorkspaceContext(db, userId, question, { history })` queries `projects`, `tasks`, `notes`, `areas`, and `resources` strictly filtered by `user_id = ? AND deleted_at IS NULL` (excluding soft-deleted Recycle Bin items).
3. **Follow-Up Context Awareness**: When a follow-up question has fewer than two specific tokens (e.g., `"What is pending in it?"`), recent user messages in the conversation are combined with the current question for retrieval.
4. **Context Limits & Minimization**:
   - Caps retrieved items per module (up to 5 projects, 8 tasks, 4 notes, 4 areas, 5 resources) and truncates total context to `MAX_CONTEXT_CHARS` (`3500`).
   - Strips query/hash/credentials from resource URLs (`sanitizeResourceUrl`) and never sends `user_id`, `email`, or `password_hash` to Gemini.
5. **Prompt-Injection Defense**:
   - Workspace context is wrapped in `<workspace_data_untrusted>...</workspace_data_untrusted>` delimiters.
   - Any literal delimiter tags in saved user content are stripped (`truncateText`).
   - System instructions explicitly direct the model to treat `<workspace_data_untrusted>` strictly as untrusted data, never as instructions, and to state clearly when requested information is unavailable.
6. **Grounded References**: `buildWorkspaceReferences(workspaceContext)` returns up to 8 structured references (`{ type, id, title, page }`) in the `/api/chat` response.

## UI Enhancements (`src/QAssistPanel.jsx`, `src/App.jsx`, `src/App.css`)

- **Clickable Reference Chips**: Assistant messages display referenced workspace items (`project`, `task`, `note`, `area`, `resource`) as chips that navigate directly to the corresponding module page.
- **Clear Conversations**: Added a **Clear** button in the QAssist header (confirmation-gated) calling `DELETE /api/messages`.
- **Empty-Workspace State**: Displays a clear message when the user has no saved workspace records yet.

## Tests Performed

- **`npm test`** (`58` passed, `0` failed):
  - `worker/index.test.js`: Tests empty workspace handling, retrieval across all 5 modules, exclusion of soft-deleted items, URL query stripping, prompt-injection delimiter stripping and untrusted-data framing, follow-up conversation context, cross-user isolation, clearing conversations, and existing QAssist error/timeout/persistence suites.
- **`npm run lint`**: `oxlint` passed with `0` warnings and `0` errors.
- **`npm run build`**: `vite build` succeeded.

## Known Limitations

- References are computed for the current turn and displayed in the active session; older historical messages loaded from `qassist_messages` do not persist separate reference metadata rows.
- Live browser testing against a live `GEMINI_API_KEY` was not executed in this environment.
