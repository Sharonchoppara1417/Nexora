# Nexora Feature 9 – AI Summarizer

## Overview

The AI Summarizer lets users summarize any saved note using the existing QAssist/Gemini Worker pipeline, producing a structured breakdown while never modifying the original note.

## Backend (`worker/qassist.js`, `worker/index.js`)

- **Endpoint**: `POST /api/notes/:id/summarize` (authenticated via `requireAuthenticatedUser`, `405` for non-POST).
- **Ownership & Validation**:
  - Verifies `id` belongs to `user_id` and `deleted_at IS NULL` (`404` otherwise).
  - Rejects notes with empty content (`400 Bad Request`).
  - Caps note content at `MAX_SUMMARIZE_NOTE_CHARS` (`12000` characters) and sets `truncated: true` in the response when truncated.
- **Prompt & Parsing**:
  - `buildNoteSummaryPrompt` wraps note text in `<note_content_untrusted>` delimiters (stripping spoofed tags) and instructs Gemini to ground `shortSummary`, `detailedSummary`, `importantPoints`, and `actionItems` in the note while separating AI recommendations into `suggestedNextSteps`.
  - `parseNoteSummaryResponse` validates JSON structure and normalizes string arrays.

## Frontend (`src/NoteSummarizerModal.jsx`, `src/App.jsx`, `src/App.css`)

- Added **Summarize** button on saved notes in the **Notes** page (plus a content textarea when editing a note so users can add or update note content).
- `NoteSummarizerModal` displays loading, error/retry, and truncation states, and renders:
  - **Short Summary** & **Detailed Summary** (`Extracted`)
  - **Important Points** (`From Note`)
  - **Action Items** (`From Note`) with checkboxes, project selector, and explicit confirmation bar before creating tasks (`POST /api/tasks`)
  - **Suggested Next Steps** (`AI Suggestion`)
  - **Copy Summary** (copies Markdown to clipboard) and **Save as New Note** (explicit confirmation before `POST /api/notes`, leaving the original note untouched).

## Tests Performed

- **`npm test`** (`59` passed, `0` failed):
  - `worker/index.test.js`: Tests unauthenticated rejection (`401`), empty note rejection (`400`), short note summarization, original note preservation, long note truncation (`12000` chars), cross-user isolation (`404`), and missing `GEMINI_API_KEY` error handling (`503`).
- **`npm run lint`**: `oxlint` passed with `0` warnings and `0` errors.
- **`npm run build`**: `vite build` succeeded.

## Known Limitations

- Live browser verification against a live `GEMINI_API_KEY` was not executed in this environment.
