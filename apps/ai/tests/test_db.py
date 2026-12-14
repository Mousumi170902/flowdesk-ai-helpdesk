"""Checks the limits PostgreSQL itself puts on the analyst, without the SQL guard in front.

Needs ANALYST_DATABASE_URL pointing at a migrated FlowDesk database as the flowdesk_analyst role.
"""

import os

import pytest

from app.db import AnalystSession, QueryError

DSN = os.environ.get("ANALYST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not DSN, reason="ANALYST_DATABASE_URL is not set")


@pytest.fixture
def session():
    db = AnalystSession(DSN, statement_timeout_ms=500, row_limit=3)
    yield db
    db.close()


def test_reads_reporting_views_with_a_row_limit(session):
    result = session.run("SELECT day, created FROM v_daily_ticket_volume ORDER BY day DESC")
    assert result.columns == ["day", "created"]
    assert 1 <= len(result.rows) <= 3
    assert isinstance(result.rows[0][0], str)  # dates come back as ISO strings

    capped = session.run("SELECT generate_series(1, 10) AS n")
    assert capped.rows == [[1], [2], [3]] and capped.truncated


def test_cannot_read_base_tables_write_or_run_long(session):
    with pytest.raises(QueryError, match="permission denied"):
        session.run("SELECT email, password_hash FROM users")
    with pytest.raises(QueryError, match="read-only transaction"):
        session.run("CREATE TEMP TABLE scratch (id int)")
    with pytest.raises(QueryError, match="statement timeout"):
        session.run("SELECT pg_sleep(2)")
    # The session still works after errors.
    assert session.run("SELECT 1 AS ok").rows == [[1]]
