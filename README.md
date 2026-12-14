# FlowDesk

A real-time service desk: requesters raise tickets, managers approve sensitive requests, agents work them against SLA deadlines, and everyone sees changes live. Claude triages new tickets and answers plain-English questions about the data.

> **Status:** the backend and the Angular frontend are done. The Python AI service, Docker Compose and CI are being added.

## Backend highlights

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
  - SQL views feed the dashboard, a Power BI / Excel CSV export and the AI analyst.
  - The CSV export guards against spreadsheet formula injection.
- **AI triage with a fallback.** Claude picks the category and priority and drafts a reply. If the AI service is down, a keyword classifier answers instead, so tickets can always be created.
- **API docs.** OpenAPI 3.1 docs are generated from the same zod schemas that validate requests, at `/api/docs`.
- **Tests.** 50 integration and unit tests (Vitest + Supertest) run against a real PostgreSQL database.

## Frontend highlights

- **Angular 21, zoneless, signals only.** Standalone components, the new `@if` / `@for` control flow and Tailwind CSS 4.
- **One dashboard per role.**
  - Managers get KPIs, created-vs-resolved trends, approvals and agent performance.
  - Agents get their queue ordered by SLA deadline.
  - Requesters get their open requests and fixes waiting for confirmation.
- **Live without refreshing.** Socket.IO pushes new notifications, ticket changes and which teammates are online. Changed rows flash in the ticket list.
- **Smart ticket form.** It suggests a category and priority while the user types, and warns when a request will need a manager's approval.
- **Sessions that survive token expiry.**
  - The access token is kept in memory only.
  - On a 401 the interceptor refreshes once and retries. Parallel requests share that one refresh, because the server rotates the cookie and would treat a second, parallel use as theft.
- **Accessible charts.**
  - Chart.js trends come with a legend and a "Show table" view.
  - The colors are checked for color-blind contrast.
  - Numbers show "—" until they load, never a misleading 0.
- **Insights page.** Ask the AI analyst questions in plain English, or export a CSV for Power BI / Excel.

## Tech stack

| Layer | Tools |
| --- | --- |
| API | Node.js 24, TypeScript, Express 5, zod, Socket.IO, pino |
| Database | PostgreSQL (full-text search, views, enums, generated columns) |
| Auth | JWT access tokens, rotating refresh tokens, bcrypt |
| Web | Angular 21 (signals, zoneless), Tailwind CSS 4, Chart.js, lucide icons |
| Tests | Vitest, Supertest, socket.io-client, Angular TestBed |

## Run it locally

You need Node.js 22 or newer. You don't need Docker or an installed PostgreSQL: a local database runs from npm.

```bash
cd apps/api
npm install
npm run db:local          # terminal 1: starts PostgreSQL on port 5433
npm run db:seed           # terminal 2: creates tables and loads demo data
npm run dev               # API on http://localhost:4000, docs at /api/docs
npm test                  # runs the test suite against the flowdesk_test database

cd ../web
npm install
npm start                 # http://localhost:4200, proxies /api and /socket.io to the API
npm test                  # unit tests
```

Demo accounts (password `Demo@1234`):

| Role | Email |
| --- | --- |
| Admin | admin@flowdesk.dev |
| Manager | manager@flowdesk.dev |
| Agent | agent@flowdesk.dev |
| Requester | customer@flowdesk.dev |
