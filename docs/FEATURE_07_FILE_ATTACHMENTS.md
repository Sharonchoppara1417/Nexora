# Nexora Feature 7 – File Attachments

## Storage Architecture & Cloudflare R2 Evaluation

Inspection of `wrangler.jsonc` confirmed that Nexora currently binds `DB` (Cloudflare D1) and `ASSETS` (static assets), with **no R2 bucket or binding configured yet**.

- **Design**: Binary file contents are **never** stored in D1. D1 stores only attachment metadata (`attachments` table in `migrations/0007_file_attachments.sql`), while binary objects are stored in Cloudflare R2 via the `env.ATTACHMENTS` binding.
- **Required Cloudflare Setup (before production use)**:
  1. Create an R2 bucket in Cloudflare (e.g., `npx wrangler r2 bucket create nexora-attachments`).
  2. Add the binding to `wrangler.jsonc`:
     ```jsonc
     "r2_buckets": [
       {
         "binding": "ATTACHMENTS",
         "bucket_name": "nexora-attachments"
       }
     ]
     ```
  3. Optionally configure `MAX_ATTACHMENT_BYTES` in `vars` (defaults to `5242880` = 5 MB).
  4. Apply `migrations/0007_file_attachments.sql` to the target D1 database when ready to deploy.
- When `env.ATTACHMENTS` is not bound, attachment endpoints return `503` with a clear configuration message.

## Supported Types & Server Validation (`worker/attachments.js`, `worker/index.js`)

- **Target Entities**: `note`, `project`, and `task` (verified against `user_id = ? AND deleted_at IS NULL`).
- **Supported File Types**: `application/pdf`, `image/png`, `image/jpeg`, `image/webp`, and `image/gif`.
- **Content Verification**: Server inspects file magic bytes (`%PDF-`, PNG signature, JPEG `FF D8 FF`, `GIF87a`/`GIF89a`, `RIFF....WEBP`) to reject spoofed MIME types.
- **Size Limit**: Configurable via `env.MAX_ATTACHMENT_BYTES` (default 5 MB; empty files rejected with `400`, oversized files rejected with `413`).
- **Safe Storage Keys**: Generated server-side as `users/<userId>/<entityType>/<entityId>/<uuid>.<ext>`; `storage_key` is never exposed to the client and path-traversal characters in filenames are stripped via `sanitizeFileName()`.

## API Endpoints

- `GET /api/attachments` (optional `?entityType=...&entityId=...`): Lists attachment metadata for the authenticated user.
- `POST /api/attachments`: Accepts `multipart/form-data` (`entityType`, `entityId`, `file`), validates ownership/type/magic-bytes/size, writes to R2, and inserts metadata into D1 (rolling back R2 object if D1 insert fails).
- `GET /api/attachments/:id/content?disposition=inline|attachment`: Streams file bytes through the authenticated Worker with `X-Content-Type-Options: nosniff` and `Cache-Control: private, no-store` (no public R2 URLs).
- `DELETE /api/attachments/:id`: Deletes the R2 object and D1 metadata row after verifying `user_id`.

## UI Implementation (`src/AttachmentSection.jsx`, `src/App.jsx`, `src/App.css`)

- Integrated `AttachmentSection` into **Notes**, **Projects**, and **Tasks** items.
- Uses `XMLHttpRequest` (`withCredentials = true`) to show live upload progress (`0–100%`) and success/error feedback.
- Displays file name, type badge (`PDF`, `PNG`, etc.), size, and upload date, with **Preview** (accessible modal for images and PDFs), **Download**, and **Remove** actions.

## Tests Performed

- **`npm test`** (`56` passed, `0` failed):
  - `worker/attachments.test.js`: Tests `sanitizeFileName`, `buildStorageKey`, `matchesMagicBytes`, and `resolveMaxAttachmentBytes`.
  - `worker/index.test.js`: Tests upload to note/task/project, inline preview & attachment download headers, unsupported MIME rejection (`400`), magic-byte spoof rejection (`400`), oversized file rejection (`413`), unauthenticated access (`401`), cross-user isolation (`404`), and removal cleaning up both D1 and R2.
- **`npm run lint`**: `oxlint` passed with `0` warnings and `0` errors.
- **`npm run build`**: `vite build` succeeded.

## Known Limitations

- Production R2 bucket creation and `wrangler.jsonc` binding activation are intentionally deferred until explicitly approved.
- Live browser upload/preview testing in an authenticated session was not executed in this environment.
