# Nexora

**One workspace. Everything connected.**

Nexora is a productivity workspace designed to bring notes, projects, tasks, areas, resources, and AI-assisted support together in one application.

It is built with React and Vite, with a Cloudflare Worker backend, Cloudflare D1 database, and Google Gemini-powered QAssist.

## Features

- **Dashboard:** View and manage your workspace activity.
- **Notes:** Create, edit, and organize notes.
- **Projects:** Manage projects and their information.
- **Tasks:** Track and manage tasks.
- **Areas:** Organize ongoing responsibilities and categories.
- **Resources:** Keep useful resources in one place.
- **QAssist:** Ask questions and receive AI-assisted responses.
- **Authentication:** User registration, login, and session-based authentication.
- **Workspace data:** Store and manage user-specific workspace information.
- **Responsive interface:** Light and dark themes with responsive layouts.

## 📸 Application Screenshots

Explore Nexora's interface and key features.

### Dashboard
![Nexora Dashboard](public/screenshots/dashboard.png)

### Notes
![Nexora Notes](public/screenshots/notes.png)

### Projects
![Nexora Projects](public/screenshots/projects.png)

### Tasks
![Nexora Tasks](public/screenshots/tasks.png)

### AI Assistant
![Nexora AI Assistant](public/screenshots/AI-Assistant.png)

### Dark Theme
![Nexora Dark Theme](public/screenshots/dark-theme.png)

## Technology stack

| Layer | Technology |
|---|---|
| Frontend | React, JavaScript, CSS |
| Development and build | Vite |
| Backend | Cloudflare Workers |
| Database | Cloudflare D1 |
| AI integration | Google Gemini |
| API communication | HTTP and JSON |
| Testing | Node.js test runner |
| Code quality | Oxlint |

## Architecture

```mermaid
flowchart TD
    A[User Browser] --> B[React + Vite Frontend]
    B --> C[Cloudflare Worker API]
    C --> D[Cloudflare D1 Database]
    C --> E[Google Gemini API]
    E --> C
    C --> B
```

The React application communicates with the Worker through the `/api` routes. The Worker handles authentication, workspace operations, database access, and QAssist requests.

The Gemini API key is kept on the backend and is not exposed to the browser.

## Project structure

```text
researchflow/
├── docs/                 # Project documentation
├── migrations/           # Cloudflare D1 migrations
├── public/               # Static assets and favicon
├── scripts/              # Utility scripts
├── server/               # Legacy Express and SQLite implementation
├── src/                  # React frontend
├── worker/               # Cloudflare Worker backend
├── index.html            # Application HTML entry
├── package.json          # Dependencies and scripts
├── vite.config.js        # Vite configuration
└── wrangler.jsonc        # Cloudflare configuration
```

The `server/` directory contains a legacy Express and SQLite implementation. The current deployed application uses Cloudflare Workers and D1.

## Requirements

- Node.js 22.5 or later
- npm
- A Cloudflare account for Worker development and deployment
- A Google Gemini API key for QAssist

## Local setup

### 1. Install dependencies

```bash
npm install
```

### 2. Configure local environment

Copy the example files if you need their local configuration:

```powershell
Copy-Item .dev.vars.example .dev.vars
Copy-Item .env.example .env
```

Set your Gemini API key in `.dev.vars` locally.

Never commit `.dev.vars`, `.env`, or API keys to GitHub. Do not put the Gemini API key in a `VITE_*` frontend variable.

### 3. Apply local database migrations

```bash
npm run cf:d1:local
```

This applies pending local D1 migrations. It does not reset the database.

### 4. Start local development

Open two terminals in the project folder.

Terminal 1 – Cloudflare Worker:

```bash
npx wrangler dev
```

Terminal 2 – Vite frontend:

```bash
npm run dev -- --host 127.0.0.1
```

Open:

```text
http://127.0.0.1:5173/
```

Vite proxies `/api` requests to the local Worker at `http://127.0.0.1:8787`.

Alternatively, use the Cloudflare build-and-preview command:

```bash
npm run cf:dev
```

## Available commands

| Command | Purpose |
|---|---|
| `npm run dev` | Start Vite development server |
| `npm run build` | Build the frontend |
| `npm run preview` | Preview the Vite production build |
| `npm run lint` | Run Oxlint |
| `npm test` | Run frontend and Worker tests |
| `npm run test:worker` | Run Worker tests |
| `npm run cf:dev` | Build and start Wrangler development |
| `npm run cf:deploy` | Build and deploy the Cloudflare Worker |
| `npm run cf:d1:local` | Apply local D1 migrations |
| `npm run cf:d1:remote` | Apply remote D1 migrations |

## Testing and quality checks

Run the following commands before preparing a release:

```bash
npm test
npm run lint
npm run build
```

Check that all tests pass, lint reports no issues, and the production build completes successfully.

## Cloudflare deployment

Nexora is configured to use Cloudflare Workers and D1.

Before deploying:

1. Verify the Cloudflare account and Worker configuration.
2. Verify the D1 database binding.
3. Confirm that required remote migrations have been applied.
4. Confirm that the `GEMINI_API_KEY` Worker secret is configured.
5. Confirm that the production application and database are backed up.

To apply pending remote migrations, when explicitly required:

```bash
npm run cf:d1:remote
```

To build and deploy:

```bash
npm run cf:deploy
```

**Important:** Remote database migrations and deployments affect production. Review the changes and obtain approval before running these commands. Never commit credentials, production database exports, or local environment files.

## Security notes

- Gemini API requests are handled by the backend.
- API keys must remain in server-side secrets.
- Authentication uses session cookies.
- User workspace data is handled through the Worker and D1.
- Local environment files and database backups must remain private.
- Review `.gitignore` before publishing the repository.

## Future direction

Nexora is being developed as a productivity workspace, with a longer-term direction toward supporting both individual workspaces and team collaboration.

Future enhancements may include expanded collaboration capabilities and additional AI-assisted workflows.

---

**Nexora — One workspace. Everything connected.**
