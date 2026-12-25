"""The "ask your data" analyst.

The model writes SQL over the reporting views and runs it through a read-only
tool, then answers in plain English. The response lists every query that ran,
so a manager can check where each number came from.
"""

import json
from collections.abc import Callable

from anthropic import beta_tool
from anthropic.lib.tools import ToolError
from pydantic import BaseModel

from .db import QueryError, QueryResult
from .llm import FALLBACK_OPTIONS, MODEL
from .sql_guard import UnsafeSql, check_sql

MAX_QUERIES = 6
ROWS_SHOWN_TO_MODEL = 50

SYSTEM = """\
You are FlowDesk's data analyst. Managers ask about their service desk's tickets, and you answer \
from the data.

Query PostgreSQL with the run_sql tool. You can read only these views:

v_ticket_facts: one row per ticket
  id uuid, code text (like FD-1042), title text
  category text: access | billing | network | hardware | software | other
  priority text: urgent | high | medium | low
  status text: new | pending_approval | approved | rejected | in_progress | on_hold | resolved | closed
  triaged_by text: ai | rules | manual
  requester text, assignee_id uuid, assignee text (null when unassigned)
  created_at, first_response_at, resolved_at, closed_at, sla_due_at: timestamptz; created_date: date
  is_open boolean: status is new, pending_approval, approved, in_progress or on_hold
  sla_breached boolean: resolved after its deadline, or still open past it
  first_response_minutes numeric, resolution_hours numeric (null until resolved)

v_daily_ticket_volume: day date, created bigint, resolved bigint. One row per calendar day, zero days included.
v_agent_performance: agent_id, agent, open_tickets, resolved_tickets, avg_resolution_hours, sla_met_pct. Active agents only.
v_sla_summary: priority, total, breached, met_pct. All time, rejected tickets excluded.

How to work:
- "Last N days" means today and the N-1 days before it: created_at >= current_date - (N - 1). \
The dashboard uses the same rule.
- "This month" starts at date_trunc('month', now()). Weeks start on Monday.
- SLA met % is resolved tickets with sla_breached = false divided by resolved tickets, unless the \
question says otherwise.
- Prefer one query that answers the whole question. Round numbers sensibly, order rows usefully and \
LIMIT long lists.
- If a query fails, read the error, fix the SQL and try again.
- Every number in your answer must come from a query result. If the data can't answer the question, \
say so.
- If the question isn't about this ticket data, say what you can answer instead, without querying.

Answer in one to four plain sentences with the key numbers. Set table_query to the query_number of \
the result that best supports your answer, or null when a table wouldn't help (for example, a \
single number).
"""


class AnalystAnswer(BaseModel):
    answer: str
    table_query: int | None


class QueryLog(BaseModel):
    sql: str
    row_count: int


class Table(BaseModel):
    columns: list[str]
    rows: list[list[object]]


class AskResponse(BaseModel):
    answer: str
    queries: list[QueryLog]
    table: Table | None


class AnalystError(Exception):
    """The analyst finished without an answer."""


REFUSED = "I can't help with that question. Try asking about tickets, SLAs, agents or categories."


def ask(client, run_query: Callable[[str], QueryResult], question: str) -> AskResponse:
    ran: list[tuple[str, QueryResult]] = []

    @beta_tool
    def run_sql(sql: str) -> str:
        """Run one read-only PostgreSQL query on the FlowDesk reporting views and return the rows as JSON.

        Call this whenever the answer needs numbers or rows from the ticket data.

        Args:
            sql: A single SELECT (or WITH ... SELECT) over v_ticket_facts, v_daily_ticket_volume, v_agent_performance or v_sla_summary.
        """
        if len(ran) >= MAX_QUERIES:
            raise ToolError("Query limit reached. Answer with the results you already have.")
        try:
            statement = check_sql(sql)
            result = run_query(statement)
        except (UnsafeSql, QueryError) as error:
            raise ToolError(str(error)) from error
        ran.append((statement, result))
        return json.dumps(
            {
                "query_number": len(ran),
                "columns": result.columns,
                "rows": result.rows[:ROWS_SHOWN_TO_MODEL],
                "row_count": len(result.rows),
                "more_rows_not_shown": result.truncated or len(result.rows) > ROWS_SHOWN_TO_MODEL,
            },
            default=str,
        )

    runner = client.beta.messages.tool_runner(
        model=MODEL,
        max_tokens=8000,
        system=SYSTEM,
        tools=[run_sql],
        messages=[{"role": "user", "content": question}],
        output_config={"effort": "medium"},
        output_format=AnalystAnswer,
        max_iterations=8,
        # Each turn resends the conversation so far; caching it makes the later turns cheaper.
        cache_control={"type": "ephemeral"},
        **FALLBACK_OPTIONS,
    )
    final = runner.until_done()
    if final.stop_reason == "refusal":
        return AskResponse(answer=REFUSED, queries=[], table=None)
    parsed = final.parsed_output
    if parsed is None:
        raise AnalystError(f"No final answer (stop_reason={final.stop_reason}).")

    table = None
    if parsed.table_query is not None and 1 <= parsed.table_query <= len(ran):
        result = ran[parsed.table_query - 1][1]
        table = Table(columns=result.columns, rows=result.rows)
    return AskResponse(
        answer=parsed.answer,
        queries=[QueryLog(sql=sql, row_count=len(result.rows)) for sql, result in ran],
        table=table,
    )
