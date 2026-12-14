# FlowDesk AI service

A FastAPI service that the FlowDesk API calls for two Claude features:

| Endpoint | What it does |
| --- | --- |
| `POST /triage` | Returns a category, priority, summary and suggested first reply as structured output. |
| `POST /ask` | Runs the data analyst: Claude queries the reporting views through a read-only `run_sql` tool and answers with the SQL it ran and a result table. |
| `GET /health` | Reports whether a Claude credential and the analyst database are configured. |

## Run it

```bash
python -m venv .venv
.venv/bin/pip install -r requirements-dev.txt
ant auth login                      # or: export ANTHROPIC_API_KEY=...
export ANALYST_DATABASE_URL=postgresql://flowdesk_analyst:<password>@localhost:5433/flowdesk
export AI_SERVICE_TOKEN=<same value as in apps/api/.env>
.venv/bin/uvicorn app.main:app --port 8000
.venv/bin/pytest                    # the database tests run when ANALYST_DATABASE_URL is set
```

The API's migrations create the `flowdesk_analyst` role. It can sign in once the API has started with `ANALYST_DB_PASSWORD` set.

## Settings

| Variable | Default | Purpose |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | (none) | Claude credential. An `ant auth login` profile works too. Without one, `/triage` and `/ask` return 503 and the API falls back to keyword rules. |
| `ANALYST_DATABASE_URL` | (none) | Connection string for the read-only analyst role. |
| `AI_SERVICE_TOKEN` | (none) | Shared secret. When set, calls without a matching `x-internal-token` header are refused. |
| `ANALYST_STATEMENT_TIMEOUT_MS` | 5000 | Time limit for each analyst query. |
| `ANALYST_ROW_LIMIT` | 200 | Most rows returned by one query. |
