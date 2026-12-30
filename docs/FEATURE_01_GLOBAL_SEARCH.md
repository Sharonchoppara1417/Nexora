# Nexora Feature 1 – Global Search

## Feature Overview

Global Search provides a unified, keyboard-accessible search experience across all five core workspace modules in Nexora:

1. **Notes**
2. **Projects**
3. **Tasks**
4. **Areas**
5. **Resources**

Users can open the search dialog from the application header or by pressing `Ctrl+K` (or `⌘K` on macOS), type a query, and navigate directly to the matching module.

## UI Implementation

- **Header Entry Point (`src/App.jsx`)**: Added a `Search` trigger button in `.header-actions` displaying the platform-appropriate shortcut hint (`Ctrl K` or `⌘K` on macOS).
- **Global Keyboard Shortcut (`src/App.jsx`)**: Registered a document-level `keydown` listener for `Ctrl+K` / `Cmd+K` when the user is authenticated (suppressed when the confirmation dialog is open).
- **Search Dialog (`src/GlobalSearch.jsx`)**:
  - Accessible modal dialog (`role="dialog"`, `aria-modal="true"`, `aria-label="Global search"`) with `Escape` to close, `Tab` focus trapping, and focus restoration to the triggering element on close.
  - Background shell regions (`sidebar`, `main-content`, `right-panel`) are marked `inert` while the search dialog is open.
  - Debounced input (`250ms`), `AbortController` cancellation, and a monotonic request sequence counter (`requestSeqRef`) to prevent stale responses from overwriting newer results.
  - Clear search button, loading indicator, error state with retry action, and helpful empty states for both initial and zero-result queries.
  - Grouped results by category (Notes, Projects, Tasks, Areas, Resources) with per-group result counts and keyboard navigation (`ArrowUp`, `ArrowDown`, `Enter`).
  - Selecting a result closes the dialog and navigates to the item's corresponding page (`activePage`), clearing any active resource filters when navigating to Resources.
- **Styling (`src/App.css`)**: Styled with existing CSS design tokens (`--modal-background`, `--color-*`, `--space-*`, `--radius-*`), supporting both dark and light themes as well as desktop and mobile viewports.

## API Endpoints

### `GET /api/search?q=<query>`

- **Authentication**: Requires a valid `rf_session` cookie (`requireAuthenticatedUser`). Returns `401` if unauthenticated.
- **Method Validation**: Only `GET` is allowed (`405 Method Not Allowed` otherwise).
- **Query Handling**:
  - Missing or whitespace-only `q` returns `200` with empty grouped results (`totalCount: 0`) without querying D1.
  - Queries longer than `120` characters return `400 Bad Request`.
- **Response Shape**:

```json
{
  "query": "quantum",
  "results": {
    "notes": [{ "id": 1, "title": "...", "category": "...", "date": "...", "color": "...", "snippet": "..." }],
    "projects": [{ "id": 1, "name": "...", "category": "...", "priority": "...", "status": "..." }],
    "tasks": [{ "id": 1, "title": "...", "project": "...", "projectId": 1, "completed": false }],
    "areas": [{ "id": 1, "name": "...", "description": "...", "category": "..." }],
    "resources": [{ "id": 1, "title": "...", "url": "...", "category": "..." }]
  },
  "totalCount": 5
}
```

## Search Behavior

- **Case-insensitive partial-word matching** using `LOWER(column) LIKE ? ESCAPE '\'` with `%<escaped_query>%`.
- **Matched fields**:
  - **Notes**: `title`, `content`, `category` (returns a normalized, truncated `snippet` up to 140 characters).
  - **Projects**: `name`, `category`, `priority`, `status`.
  - **Tasks**: `tasks.title` and joined `projects.name`.
  - **Areas**: `name`, `description`, `category` (returns a truncated `description` up to 140 characters).
  - **Resources**: `title`, `url`, `category`.
- **Ordering & Limits**: Title/name matches are prioritized before description/content matches (`ORDER BY CASE WHEN LOWER(...) LIKE ? ... THEN 0 ELSE 1 END, id DESC`), capped at `8` results per category (maximum `40` results per request).

## Security and User Isolation

- **Session Enforcement**: `/api/search` runs behind `requireAuthenticatedUser(request, db)`.
- **Strict Data Isolation**: Every D1 query filters by `user_id = ?` (and `tasks.user_id = ? AND projects.user_id = ?` for tasks), leveraging the existing `idx_*_user_id` indexes from `0002_authentication.sql`.
- **Parameterized Queries & Wildcard Escaping**: All SQL values use bound parameters, and `%`, `_`, and `\` in search input are escaped via `escapeLikePattern` so user input cannot act as a wildcard.
- **Minimal Payload**: Only safe display fields are selected and returned; `user_id` and `password_hash` are never exposed.

## Tests Performed

- **`npm test`**: `34` passed, `0` failed (`worker/*.test.js` and `src/*.test.js`), including new Global Search tests covering:
  - Matching notes, projects, tasks, areas, and resources.
  - Case-insensitive and partial-word matching.
  - Empty and missing queries.
  - Zero-result responses.
  - Unauthenticated (`401`) rejection.
  - Cross-user data isolation.
  - Query length validation (`> 120` chars -> `400`) and method validation (`405`).
  - `LIKE` wildcard escaping (`%` / `_`).
  - Per-category result limit (`8`).
- **`npm run lint`**: `oxlint` passed with `0` warnings and `0` errors across `21` files.
- **`npm run build`**: `vite build` succeeded (`179` modules transformed).

## Known Limitations

- Selecting a search result navigates to the target module page (`Notes`, `Projects`, `Tasks`, `Areas`, or `Resources`) rather than opening an item-specific detail drawer (as individual detail views do not exist in the current app architecture).
- Live browser interaction (opening the dialog via `Ctrl+K` / `⌘K` and clicking results in an authenticated browser session) has not been executed in this environment.
