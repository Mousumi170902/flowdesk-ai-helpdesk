import pytest

from app.sql_guard import UnsafeSql, check_sql


@pytest.mark.parametrize(
    "sql",
    [
        "SELECT count(*) FROM v_ticket_facts;",
        "with w as (select date_trunc('week', created_at) as wk from v_ticket_facts) select wk, count(*) from w group by 1",
        "SELECT title FROM v_ticket_facts WHERE title ILIKE '%update; drop table%' -- delete later",
        "SELECT $$insert$$ AS word, E'it\\'s; fine' AS note, created_at FROM v_ticket_facts",
    ],
)
def test_allows_a_single_read_query(sql):
    assert not check_sql(sql).endswith(";")


@pytest.mark.parametrize(
    ("sql", "reason"),
    [
        ("DELETE FROM tickets", "Only SELECT"),
        ("SELECT 1; DROP TABLE users", "one statement"),
        ("WITH gone AS (DELETE FROM tickets RETURNING *) SELECT * FROM gone", "DELETE"),
        ("SELECT * INTO ticket_copy FROM v_ticket_facts", "INTO"),
        ("SELECT pg_sleep(60)", "pg_sleep"),
        ("SELECT 'unclosed", "Unclosed"),
    ],
)
def test_rejects_writes_and_tricks(sql, reason):
    with pytest.raises(UnsafeSql, match=reason):
        check_sql(sql)
