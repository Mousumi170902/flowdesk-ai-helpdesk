"""HTTP tests with a stand-in for the model client, so they run without a credential or network."""

from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app import main
from app.analyst import AnalystAnswer
from app.config import Settings
from app.db import QueryResult
from app.triage import Triage

TOKEN = "internal-token-for-tests"
AUTH = {"x-internal-token": TOKEN}


class FakeMessages:
    """Records each call and returns a canned final message. tool_runner runs the given SQL through the real tool."""

    def __init__(self, parsed=None, stop_reason="end_turn", sql_to_run=()):
        self.parsed, self.stop_reason, self.sql_to_run = parsed, stop_reason, sql_to_run
        self.calls: list[dict] = []
        self.tool_outputs: list[str] = []

    def _final(self):
        return SimpleNamespace(stop_reason=self.stop_reason, parsed_output=self.parsed)

    def parse(self, **kwargs):
        self.calls.append(kwargs)
        return self._final()

    def tool_runner(self, **kwargs):
        self.calls.append(kwargs)
        (tool,) = kwargs["tools"]

        def until_done():
            for sql in self.sql_to_run:
                try:
                    self.tool_outputs.append(tool.call({"sql": sql}))
                except Exception as error:  # the real runner sends these back to the model as is_error results
                    self.tool_outputs.append(f"error: {error}")
            return self._final()

        return SimpleNamespace(until_done=until_done)


@pytest.fixture
def make_app():
    executed: list[str] = []

    def run_query(sql: str) -> QueryResult:
        executed.append(sql)
        return QueryResult(columns=["category", "tickets"], rows=[["software", 34], ["network", 19]], truncated=False)

    def build(messages: FakeMessages | None):
        main.app.dependency_overrides = {
            main.get_settings: lambda: Settings(analyst_database_url="postgresql://unused", internal_token=TOKEN),
            main.get_llm: lambda: SimpleNamespace(beta=SimpleNamespace(messages=messages)) if messages else None,
            main.get_query_runner: lambda: run_query,
        }
        return TestClient(main.app), executed

    yield build
    main.app.dependency_overrides = {}


TICKET = {"title": "VPN keeps disconnecting", "description": "It drops every few minutes since this morning."}


def test_refuses_callers_without_the_internal_token(make_app):
    client, _ = make_app(FakeMessages())
    assert client.post("/triage", json=TICKET).status_code == 401
    assert client.post("/triage", json=TICKET, headers={"x-internal-token": "wrong"}).status_code == 401


def test_reports_a_missing_credential(make_app):
    client, _ = make_app(None)
    assert client.get("/health").json() == {"status": "ok", "llm": False, "analyst": False}
    assert client.post("/triage", json=TICKET, headers=AUTH).status_code == 503


def test_triage_returns_structured_output_with_fallbacks_on(make_app):
    result = Triage(category="network", priority="high", summary="VPN drops every few minutes.", suggested_reply="Which network are you on?")
    messages = FakeMessages(parsed=result)
    client, _ = make_app(messages)

    response = client.post("/triage", json=TICKET, headers=AUTH)

    assert response.status_code == 200
    assert response.json() == result.model_dump()
    (call,) = messages.calls
    assert call["model"] == "claude-opus-5-5"
    assert call["output_format"] is Triage
    assert call["output_config"] == {"effort": "low"}
    assert call["fallbacks"] == "default" and "server-side-fallback-2026-07-01" in call["betas"]


def test_triage_refusal_is_an_error_so_the_api_uses_its_rules(make_app):
    client, _ = make_app(FakeMessages(stop_reason="refusal"))
    assert client.post("/triage", json=TICKET, headers=AUTH).status_code == 422


def test_ask_answers_with_the_queries_it_ran_and_the_chosen_table(make_app):
    messages = FakeMessages(
        parsed=AnalystAnswer(answer="Software has the most tickets (34).", table_query=1),
        sql_to_run=["SELECT 1; DROP TABLE users", "SELECT category, count(*) AS tickets FROM v_ticket_facts GROUP BY 1;"],
    )
    client, executed = make_app(messages)

    response = client.post("/ask", json={"question": "Which category has the most tickets?"}, headers=AUTH)

    assert response.status_code == 200
    assert response.json() == {
        "answer": "Software has the most tickets (34).",
        "queries": [{"sql": "SELECT category, count(*) AS tickets FROM v_ticket_facts GROUP BY 1", "row_count": 2}],
        "table": {"columns": ["category", "tickets"], "rows": [["software", 34], ["network", 19]]},
    }
    # The guard stopped the first statement before the database saw it, and the model was told why.
    assert executed == ["SELECT category, count(*) AS tickets FROM v_ticket_facts GROUP BY 1"]
    assert "one statement" in messages.tool_outputs[0]
