"""Read-only access to the reporting views, as the flowdesk_analyst database role."""

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from uuid import UUID

import psycopg


@dataclass
class QueryResult:
    columns: list[str]
    rows: list[list[object]]
    truncated: bool  # more rows existed than the row limit allowed


class QueryError(Exception):
    """PostgreSQL rejected or cancelled the query. The message is safe to show the model."""


def _plain(value: object) -> object:
    """Turn database values into JSON-friendly ones."""
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, (datetime, date, time)):
        return value.isoformat()
    if isinstance(value, (UUID, timedelta)):
        return str(value)
    return value


class AnalystSession:
    """One connection per question. Every query runs in its own read-only transaction with a timeout."""

    def __init__(self, dsn: str, statement_timeout_ms: int, row_limit: int):
        self._conn = psycopg.connect(dsn, connect_timeout=5)
        self._conn.read_only = True
        self._timeout_ms = int(statement_timeout_ms)
        self._row_limit = row_limit

    def run(self, sql: str) -> QueryResult:
        try:
            with self._conn.cursor() as cur:
                cur.execute(f"SET LOCAL statement_timeout = {self._timeout_ms}")
                cur.execute(sql)
                if cur.description is None:
                    raise QueryError("The statement returned no result set.")
                columns = [column.name for column in cur.description]
                rows = cur.fetchmany(self._row_limit + 1)
        except psycopg.Error as error:
            raise QueryError(error.diag.message_primary or str(error)) from error
        finally:
            self._conn.rollback()
        return QueryResult(
            columns=columns,
            rows=[[_plain(value) for value in row] for row in rows[: self._row_limit]],
            truncated=len(rows) > self._row_limit,
        )

    def close(self) -> None:
        self._conn.close()
