# Phase 5 Progress – Production Preparation

Product: Nexora (existing project currently named ResearchFlow in code and Cloudflare configuration)

## Stage 1 – Complete project inspection

**Status: PARTIALLY COMPLETE**

- Read-only inspection identified the current architecture as a Cloudflare Worker serving the Vite-built static frontend, with D1 bound to the Worker. The legacy `server/` Express/SQLite setup is not the active frontend backend.
- Root package scripts and Wrangler configuration support local Vite/Worker development, builds, tests, local/remote D1 migration commands, and Worker deployment.
- The repository checkout/history could not be inspected in the prior Stage 1 environment because Git tooling/repository metadata was unavailable. Do not infer commit history or remote configuration from that inspection.
- The legacy `server/.env` exists and contains a Gemini key variable; its value was not read. It is not the source to copy into Cloudflare.

## Stage 2 – Production environment preparation

**Overall status: PARTIALLY COMPLETE**

Inspection was completed before this document was written. No application functionality, Worker configuration, production secrets, database, migration, domain, or DNS was changed. No deployment or test suite was run in this stage.

### 1. Production environment readiness – PARTIALLY COMPLETE

- The configured Worker and remote D1 resource are reachable through the locally installed Wrangler authenticated session.
- Wrangler's read-only secret-name listing succeeded for the configured Worker. It reports a `GEMINI_API_KEY` secret name; the secret value was never requested or displayed.
- Production readiness is not fully established: the intended public frontend URL/custom domain, production origin allow-list requirements, backup/recovery evidence, and end-to-end HTTPS behavior still need explicit confirmation.

### 2. Local versus production configuration – COMPLETE (static distinction); PARTIALLY COMPLETE (remote parity)

- Local frontend API calls use the same-origin `/api` path. Vite proxies that path to `http://127.0.0.1:8787` in development.
- Local Worker secrets are expected through `.dev.vars`; `.dev.vars.example` documents `GEMINI_API_KEY` and optional `ALLOWED_ORIGINS` without values. A root `.dev.vars` file was not present at inspection time.
- The configured remote Worker uses the `DB` D1 binding and static asset binding `ASSETS`. `workers_dev` is enabled. No named Wrangler environment, explicit route, or custom domain is configured in the checked-in configuration.
- The remote D1 migration table was queried read-only against the configured database. This confirms schema migration records remotely, but does not establish that every other production setting matches local expectations.

### 3. D1 database and migration status – COMPLETE (migration record evidence)

- The configured remote D1 database was inspected without modification.
- Read-only SQL against `d1_migrations` returned both `0001_initial_schema` and `0002_authentication` as applied.
- No migration was applied during this stage.
- Migration `0002_authentication.sql` copies profile/theme fields from `legacy_user_settings` into the new per-user settings structure and then drops `legacy_user_settings`. The DROP removes that legacy table and its remaining rows after the copy. Before any future approval to apply this migration elsewhere, verify the target's recorded migration state, inspect whether the legacy table/data exist and are represented by the copy, and take/verify a recoverable backup. Do not rerun or manually replay it against an already-migrated database.

### 4. Worker and frontend configuration – PARTIALLY COMPLETE

- `wrangler.jsonc` declares the existing Worker entry point, `DB` D1 binding, `ASSETS` static assets binding backed by `dist`, API-first routing for `/api/*`, and SPA fallback behavior.
- `workers_dev: true` permits a `workers.dev` endpoint. No custom domain or explicit route is declared. No DNS/domain was configured or changed.
- Vite's local proxy and the frontend's `/api` base path fit a same-origin Worker-plus-assets production deployment.
- The exact production URL is not declared in the repository and remains a decision. A `workers.dev` URL can serve as an initial HTTPS endpoint; a custom domain is preferable for a branded portfolio launch, but requires an approved domain and separate DNS/route configuration.

### 5. Authentication, HTTPS, CORS, and security – PARTIALLY COMPLETE

- Source review found the session cookie is host-only (no `Domain`), `Path=/`, `HttpOnly`, `SameSite=Lax`, and has a finite max age. `Secure` is conditional on an HTTPS request, so the production endpoint must use HTTPS.
- The frontend requests include credentials and use same-origin `/api`; production on one Worker origin therefore does not require broad cross-origin access.
- Worker source validates request origin for mutations and has restrictive response headers. `ALLOWED_ORIGINS` is optional/configurable for approved cross-origin cases; it should not be widened without a concrete need.
- This was code/config inspection, not a live browser or deployed HTTP-header/cookie verification. Public HTTPS redirects and deployed cookie attributes remain unverified.

### 6. Secrets checklist – PARTIALLY COMPLETE

- **Verified by remote secret-name listing:** `GEMINI_API_KEY` is configured as a secret name on the existing Worker. Its value was not retrieved, shown, copied, or changed. This confirms presence only, not correctness, validity, or successful Gemini calls.
- **Required before a new Worker deployment:** retain/confirm the Gemini key through Cloudflare's secret-management interface; never place it in `wrangler.jsonc`, frontend variables, documentation, shell history, or Git.
- **Optional:** set `ALLOWED_ORIGINS` only if a real cross-origin frontend is selected; list exact HTTPS origins, never use a wildcard for authenticated APIs.
- No additional required production secret was identified in the inspected Worker configuration/source. Do not copy the legacy `server/.env` value.

### 7. Backup and recovery – PARTIALLY COMPLETE

- `researchflow-backup-before-auth.sql` exists at the project root. Only its file metadata and table-name structure were checked; user record contents were not read or exposed.
- The backup file is not covered by the current `.gitignore` patterns, while `backups/` and generated `researchflow-d1-*.sql` exports are ignored. It may contain personal/workspace data; keep it out of Git and public portfolio artifacts. Restrict local access and store any recovery copy only in an approved encrypted, access-controlled location.
- Before production migrations or deployment, establish a dated, verified, restorable production backup using Cloudflare's supported process. Do not use this local SQL file as production data or import it into production.
- No production backup/restore exercise was performed or verified in this stage.

### 8. Missing requirements – PARTIALLY COMPLETE

- Confirm the intended public production frontend URL: temporary `workers.dev` or an approved custom domain.
- Confirm the target Cloudflare account and Worker/D1 resources are the intended production resources before any write operation. The CLI session is authenticated, but this stage intentionally did not disclose account identifiers.
- Confirm the production Gemini secret is valid without revealing its value; determine whether any approved `ALLOWED_ORIGINS` value is needed.
- Establish and verify production backup/restore procedure and ownership.
- Deployed HTTPS, browser login/session behavior, API health, and Gemini operation still need deployment-time verification.
- Git repository/history readiness remains unverified from Stage 1; current `.gitignore` should additionally protect the root backup in a later GitHub-preparation task.

### 9. Risks requiring approval – COMPLETE (identified; no action taken)

- Any migration/deployment/secret update is production-impacting and requires explicit approval. The migration history shows both known migrations already applied on the configured remote D1 database.
- `0002_authentication.sql` contains a legacy-table DROP after a copy. Do not approve execution on any target until its exact migration state, legacy data, and a verified backup are established.
- A custom domain requires user-selected domain and DNS/route approval; none was configured.
- The existing root SQL backup may contain user data and is not ignored by Git. Do not add it to source control or share it publicly.

### 10. Recommended next actions – COMPLETE (recommendations only)

1. Confirm whether the first production URL should be the Worker `workers.dev` endpoint or a user-owned custom domain.
2. Confirm the intended Cloudflare account/resource identity in the Cloudflare dashboard before any production write.
3. Arrange an encrypted, verified production backup and documented restore procedure.
4. Keep the existing Gemini secret in Cloudflare; verify functionality only with a safe, approved deployment check. Do not expose or rotate it as part of preparation.
5. In the later deployment stage, build and validate locally, review any deployment plan, then request explicit approval before secret/database/deploy/domain operations. Since both migrations are already recorded remotely, do not apply them there.
6. After an approved deployment, verify HTTPS, auth/session persistence, protected API behavior, CRUD persistence/isolation, and QAssist without disclosing credentials or creating unapproved user data.
7. In a later GitHub preparation stage, add an ignore rule for `researchflow-backup-before-auth.sql` and confirm secret/data exclusions before any commit (no commit or push is authorized here).

## Evidence and scope

- Local source/configuration inspection: `wrangler.jsonc`, root and legacy `package.json`, Vite config, Worker source, `.dev.vars.example`, `.gitignore`, migration SQL, README, and backup file metadata/table names.
- Cloudflare read-only inspection: authenticated Wrangler identity command (identity details intentionally suppressed); remote D1 migration-record query; Worker secret-name listing. No secret values were read.
- No browser page was shared for this stage. No browser-based verification was performed.
- No tests/build were run because this stage was limited to production environment inspection and no code was changed.
- No production or local database contents were displayed; no files other than this progress document were changed.
