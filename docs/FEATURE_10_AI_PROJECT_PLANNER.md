# Nexora Feature 10 – AI Project Planner

## Overview

The AI Project Planner enables users to turn a project idea or objective into an editable, milestone-structured proposal using the existing QAssist/Gemini Worker architecture, and commit the approved project and selected tasks atomically to D1 after explicit confirmation.

## Backend Architecture (`worker/qassist.js`, `worker/index.js`)

- **`POST /api/projects/plan`**:
  - Authenticated via `requireAuthenticatedUser`.
  - Accepts `idea` (required, 5–2000 chars) and optional `projectName`, `description`, `duration`, `preferredPriority`, `constraints`, and `today`.
  - Wraps user inputs in `<project_brief_untrusted>` delimiters (`buildProjectPlanPrompt`) and requests structured JSON (`projectName`, `description`, `category`, `priority`, `milestones[]`).
  - `parseProjectPlanResponse` validates every field and strips any AI-invented `dueDate` to `null` when neither `duration` nor `constraints` was provided (`hasTimeframeInfo === false`).
  - Never saves records to D1 during generation.
- **`POST /api/projects/plan/commit`**:
  - Authenticated via `requireAuthenticatedUser`.
  - Validates project fields (`validateProject`), `tasks` array (`1..40` items), task priorities (`validateTaskPriority`), and due dates (`optionalDueDate`).
  - Prevents duplicate projects (`409 Conflict` if an active project with the same case-insensitive name already exists for `userId`) and deduplicates task titles within the submission.
  - Atomically inserts the project and selected tasks in `db.batch(...)`.

## Frontend (`src/ProjectPlannerModal.jsx`, `src/App.jsx`, `src/App.css`)

- Added **AI Project Planner** button in the **Projects** page header.
- `ProjectPlannerModal` provides:
  - Idea/objective input + optional Name, Duration, Preferred Priority, Constraints, and Description fields.
  - Editable proposal view showing **AI Proposal** badge, project name/category/priority controls, milestones, per-task include checkboxes, editable titles, priority selectors, due-date pickers, and dependency tags.
  - Explicit **Save Project (N Tasks)** confirmation bar before calling `POST /api/projects/plan/commit`.

## Tests Performed

- **`npm test`** (`60` passed, `0` failed):
  - `worker/index.test.js`: Tests unauthenticated rejection (`401`), stripping AI-invented dates when no timeframe is given, preserving valid dates when duration is provided, non-persistence during generation, malformed AI output rejection (`503`), atomic commit with task deduplication, duplicate project prevention (`409`), and cross-user isolation.
- **`npm run lint`**: `oxlint` passed with `0` warnings and `0` errors.
- **`npm run build`**: `vite build` succeeded.

## Known Limitations

- Task dependencies (`dependsOn`) are displayed in the review proposal for planning clarity; the `tasks` table does not yet store foreign-key task-dependency links.
- Live browser verification against a live `GEMINI_API_KEY` was not executed in this environment.
