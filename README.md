<img src=".github/banner.svg" alt="FlowDesk: AI-powered IT helpdesk with approvals, SLA tracking and live updates" width="100%"/>

# FlowDesk

[![CI](https://github.com/Mousumi170902/flowdesk-ai-helpdesk/actions/workflows/ci.yml/badge.svg)](https://github.com/Mousumi170902/flowdesk-ai-helpdesk/actions/workflows/ci.yml)

**Live demo: https://flowdesk-mco2.onrender.com** (pick a demo account on the sign-in page). It runs on free hosting: after a quiet spell the first visit takes about a minute, the sample data resets on every restart, and the Claude features are off. See [Deploy a free demo](#deploy-a-free-demo).

A real-time IT helpdesk and ticketing system. Requesters raise tickets, managers approve sensitive requests, agents work against SLA deadlines, and everyone sees changes live. Claude triages new tickets and answers plain-English questions about the data, showing the SQL it ran.

**Stack:**
- Angular 21 frontend
- Node.js + Express API with Socket.IO
- PostgreSQL
- Python FastAPI service for the Claude features
- Docker Compose and GitHub Actions

![Manager dashboard](docs/screenshots/manager-dashboard.png)

| | |
| --- | --- |
| ![Ticket list](docs/screenshots/tickets.png) | ![Ticket detail](docs/screenshots/ticket-detail.png) |
| ![New ticket with live triage](docs/screenshots/new-ticket.png) | ![Agent dashboard](docs/screenshots/agent-dashboard.png) |

## What it does

- **Requesters** raise tickets. As they type, a category and priority are suggested. They then follow progress live and confirm or reopen fixes.
- **Agents** work a queue ordered by SLA deadline. They reply to requesters or leave internal notes, attach files, and move tickets through the workflow.
- **Managers** approve access and billing requests, watch the KPIs and trends, export data for Power BI / Excel, and ask the AI analyst questions.
- **Admins** manage users and roles.

## Architecture

```mermaid
flowchart LR
  B[Browser<br/>Angular app] -->|HTTPS + WebSocket| N[nginx]
  N -->|/api, /socket.io| A[API<br/>Express + Socket.IO]
  A --> P[(PostgreSQL)]
  A -->|internal token| I[AI service<br/>FastAPI]
  I -->|Claude API| C[Claude]
  I -->|read-only role,<br/>views only| P
```

The browser never calls the AI service directly. The API signs the user in, checks the role and applies a rate limit, and only then forwards the question.

## Highlights

### Backend
- **Approval workflow as a state machine.** Ticket actions, allowed states and roles live in one table ([workflow.ts](apps/api/src/modules/tickets/workflow.ts)). The API, the UI's buttons and the tests all read it.
- **Role-based access.** There are four roles: admin, manager, agent and requester. Requesters see only their own tickets. Internal notes and AI draft replies never reach them.
- **Secure sessions.**
  - Access tokens last 15 minutes.
  - Refresh tokens are rotated on every use, live in an httpOnly SameSite cookie and are stored only as HMAC hashes.
  - Replaying an old refresh token revokes the whole session family.
- **Real time with Socket.IO.**
  - Notifications, live ticket updates and staff presence.
  - Events are sent only after the database transaction commits (an outbox pattern).
- **SLA monitor.**
  - Warns the agent at 75% of the allowed time and alerts managers on breach.
  - Safe to run on several instances (`FOR UPDATE SKIP LOCKED`).
- **Reporting layer.**
  - SQL views feed the dashboard, the CSV export and the AI analyst, so all three use one definition of "breached" and "resolution time".
  - The CSV export guards against spreadsheet formula injection.
- **API docs.** OpenAPI 3.1 docs are generated from the same zod schemas that validate requests, at `/api/docs`.

### Frontend
- **Angular 21, zoneless, signals only.** Standalone components, the `@if` / `@for` control flow and Tailwind CSS 4.
- **One dashboard per role.** Changed ticket rows flash as live updates arrive.
- **Sessions that survive token expiry.**
  - The access token is kept in memory only.
  - On a 401 the interceptor refreshes once and retries. Parallel requests share that one refresh, because the server would treat a second, parallel use of the rotated cookie as theft.
- **Accessible charts.**
  - Chart.js trends come with a legend and a "Show table" view.
  - The colors are checked for color-blind contrast.
  - Numbers show "—" until they load, never a misleading 0.

### AI (Claude)
- **Triage with structured output.**
  - Claude returns the category, priority, a one-line summary and a first reply, validated against a Pydantic schema.
  - If the AI service is down or has no credential, the API uses a keyword classifier instead, so tickets can always be created.
- **Data analyst agent.**
  - Claude writes SQL through a `run_sql` tool (the Anthropic SDK's tool runner), reads the results and answers in plain English.
  - The UI shows every query it ran and the result table it relied on.
- **Defense in depth for the analyst's SQL.**
  1. A SQL guard allows only a single SELECT.
  2. A PostgreSQL role can read the four reporting views and nothing else, so it never sees emails or password hashes.
  3. Every query runs in a read-only transaction, with a statement timeout and a row cap.
- **Production touches.**
  - If Claude declines a request, a server-side refusal fallback retries it.
  - Prompt caching makes the later turns of the agent loop cheaper.
  - Effort is set per task: low for triage, medium for analysis.
  - A shared internal token sits between the API and the AI service.

### DevOps
- **One command to run everything.** `docker compose up` starts PostgreSQL 18, the API, the AI service and nginx serving the Angular build. There are health checks, and the containers run as non-root users.
- **CI on every push.** API tests run against PostgreSQL, the web app is built and tested, the AI service runs pytest against the real analyst role, and finally the whole Compose stack is built and smoke-tested through nginx.
- **Free hosting.** A second Dockerfile builds one container in which the API also serves the Angular app, on the same origin. `render.yaml` deploys it to Render's free tier with a Neon Postgres database. Migrations take a transaction-level lock, so they also work through Neon's connection pooler.

## Tech stack

| Layer | Tools |
| --- | --- |
| Web | Angular 21 (signals, zoneless), Tailwind CSS 4, Chart.js, lucide icons |
| API | Node.js 24, TypeScript, Express 5, zod, Socket.IO, pino |
| AI service | Python, FastAPI, Anthropic SDK (Claude Opus 5.5), psycopg 3 |
| Database | PostgreSQL (full-text search, views, enums, least-privilege roles) |
| Auth | JWT access tokens, rotating refresh tokens, bcrypt |
| Tests | Vitest, Supertest, Angular TestBed, pytest |
| Delivery | Docker, Docker Compose, nginx, GitHub Actions |

## Run it with Docker

```bash
cp .env.example .env      # fill in the secrets; `openssl rand -hex 32` makes a good one
docker compose up -d --build
```

Open http://localhost:8080 and sign in with a demo account. To turn on the Claude features, set `ANTHROPIC_API_KEY` in `.env`. Without it, triage uses keyword rules and the analyst stays off.

## Deploy a free demo

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/Mousumi170902/flowdesk-ai-helpdesk)

1. Create a free Postgres database on [Neon](https://neon.tech) (pick the Singapore region, or the one closest to your Render region) and copy its connection string.
2. Click **Deploy to Render**, paste the connection string as `DATABASE_URL`, and apply. Render generates the JWT secrets.
3. When the build finishes, open the `onrender.com` URL and sign in with a demo account.

The demo reloads its sample data every time it starts, so visitors' changes do not last. On the free plan the service sleeps after 15 minutes without visits, and the first visit after that takes about a minute while it starts up again. Uploaded files are lost on restart, and the Claude features stay off unless you also deploy the AI service and set `AI_SERVICE_URL`.

## Run it for development

You need Node.js 22 or newer and Python 3.11 or newer. You don't need Docker or an installed PostgreSQL: a local database runs from npm.

```bash
# API: http://localhost:4000, docs at /api/docs
cd apps/api && npm install
npm run db:local          # terminal 1: PostgreSQL on port 5433
npm run db:seed           # terminal 2: tables and demo data
npm run dev

# Web: http://localhost:4200 (proxies /api and /socket.io to the API)
cd apps/web && npm install && npm start

# AI service (optional): http://localhost:8000
cd apps/ai && python -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
ant auth login            # or set ANTHROPIC_API_KEY
.venv/bin/uvicorn app.main:app --port 8000
```

To connect the API to the AI service, set `AI_SERVICE_URL=http://localhost:8000` in `apps/api/.env`. For the analyst, also set `ANALYST_DB_PASSWORD` there and `ANALYST_DATABASE_URL` for the AI service (see [apps/ai](apps/ai/README.md)).

## Tests

| Part | Command | What runs |
| --- | --- | --- |
| API | `cd apps/api && npm test` | 50 integration tests against a real PostgreSQL database |
| Web | `cd apps/web && npm test` | Auth interceptor, SLA countdown and activity timeline |
| AI service | `cd apps/ai && .venv/bin/pytest` | SQL guard, HTTP contract with a stubbed Claude client, and the analyst role's database limits |

## Demo accounts

All demo accounts use the password `Demo@1234`.

| Role | Email |
| --- | --- |
| Admin | admin@flowdesk.dev |
| Manager | manager@flowdesk.dev |
| Agent | agent@flowdesk.dev |
| Requester | customer@flowdesk.dev |

## Project layout

```
apps/
  api/   Express API: auth, tickets and workflow, realtime, SLA monitor, reports, migrations
  web/   Angular app and its nginx config
  ai/    FastAPI service: triage and the data analyst
compose.yaml              the full stack
Dockerfile, render.yaml   one-container build and the Render Blueprint for the free demo
.github/workflows/ci.yml  tests, builds and the Compose smoke test
```
