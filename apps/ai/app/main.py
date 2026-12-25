"""FlowDesk AI service: ticket triage and the data analyst.

Only the FlowDesk API calls this service; browsers never do. Set the same
AI_SERVICE_TOKEN on both sides so that any other caller is refused.
"""

import hmac
import logging
from collections.abc import Callable, Iterator
from functools import lru_cache
from typing import Annotated

import anthropic
import psycopg
from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

from .analyst import AnalystError, AskResponse, ask
from .config import Settings, load_settings
from .db import AnalystSession, QueryResult
from .llm import LLMRefusal, make_client
from .triage import Triage, TriageRequest, triage

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("flowdesk.ai")

app = FastAPI(title="FlowDesk AI", version="1.0.0", description="Ticket triage and the data analyst, powered by a large language model.")


@lru_cache
def get_settings() -> Settings:
    return load_settings()


@lru_cache
def get_llm() -> anthropic.Anthropic | None:
    return make_client()


def require_internal_token(
    settings: Annotated[Settings, Depends(get_settings)],
    x_internal_token: Annotated[str | None, Header()] = None,
) -> None:
    expected = settings.internal_token
    if expected and not hmac.compare_digest((x_internal_token or "").encode(), expected.encode()):
        raise HTTPException(401, "Missing or wrong x-internal-token header.")


def require_llm(llm: Annotated[anthropic.Anthropic | None, Depends(get_llm)]) -> anthropic.Anthropic:
    if llm is None:
        raise HTTPException(503, "No Anthropic credential. Set ANTHROPIC_API_KEY or run `ant auth login`.")
    return llm


def get_query_runner(settings: Annotated[Settings, Depends(get_settings)]) -> Iterator[Callable[[str], QueryResult]]:
    if not settings.analyst_database_url:
        raise HTTPException(503, "ANALYST_DATABASE_URL is not set.")
    try:
        session = AnalystSession(settings.analyst_database_url, settings.statement_timeout_ms, settings.row_limit)
    except psycopg.OperationalError as error:
        log.warning("Analyst database unreachable: %s", error)
        raise HTTPException(503, "The analyst database is unreachable.") from error
    try:
        yield session.run
    finally:
        session.close()


@app.get("/health")
def health(
    settings: Annotated[Settings, Depends(get_settings)],
    llm: Annotated[anthropic.Anthropic | None, Depends(get_llm)],
) -> dict[str, object]:
    return {"status": "ok", "llm": llm is not None, "analyst": llm is not None and settings.analyst_database_url is not None}


@app.post("/triage", dependencies=[Depends(require_internal_token)])
def post_triage(body: TriageRequest, llm: Annotated[anthropic.Anthropic, Depends(require_llm)]) -> Triage:
    try:
        return triage(llm, body)
    except LLMRefusal as error:
        raise HTTPException(422, str(error)) from error
    except (anthropic.AnthropicError, ValueError) as error:
        log.warning("Triage failed: %s", error)
        raise HTTPException(502, "Triage failed.") from error


class AskRequest(BaseModel):
    question: str = Field(min_length=5, max_length=500)


@app.post("/ask", dependencies=[Depends(require_internal_token)])
def post_ask(
    body: AskRequest,
    llm: Annotated[anthropic.Anthropic, Depends(require_llm)],
    run_query: Annotated[Callable[[str], QueryResult], Depends(get_query_runner)],
) -> AskResponse:
    try:
        return ask(llm, run_query, body.question)
    except (anthropic.AnthropicError, AnalystError) as error:
        log.warning("Analyst failed: %s", error)
        raise HTTPException(502, "The analyst could not answer that question.") from error
