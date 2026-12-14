"""Settings read from the environment, with defaults that work for local development."""

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    # Connection string for the read-only flowdesk_analyst role, e.g.
    # postgresql://flowdesk_analyst:<password>@localhost:5433/flowdesk
    analyst_database_url: str | None
    # Shared secret with the FlowDesk API; when set, calls without it are refused.
    internal_token: str | None
    statement_timeout_ms: int = 5000
    row_limit: int = 200


def load_settings() -> Settings:
    return Settings(
        analyst_database_url=os.environ.get("ANALYST_DATABASE_URL") or None,
        internal_token=os.environ.get("AI_SERVICE_TOKEN") or None,
        statement_timeout_ms=int(os.environ.get("ANALYST_STATEMENT_TIMEOUT_MS", "5000")),
        row_limit=int(os.environ.get("ANALYST_ROW_LIMIT", "200")),
    )
