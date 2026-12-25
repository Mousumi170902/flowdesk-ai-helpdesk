"""The LLM client and the request options every call shares."""

import anthropic

MODEL = "claude-opus-5-5"

# If the model declines a request on safety grounds, the API re-runs it on a
# fallback model chosen for that kind of refusal, inside the same call.
FALLBACK_OPTIONS = {"betas": ["server-side-fallback-2026-07-01"], "fallbacks": "default"}


class LLMRefusal(Exception):
    """The model, and the fallback model, declined the request."""


def make_client() -> anthropic.Anthropic | None:
    """Return a client if a credential is available, otherwise None.

    The SDK finds ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN or an `ant auth login`
    profile by itself; building the client never fails, so check what it found.
    """
    client = anthropic.Anthropic(max_retries=2, timeout=60.0)
    if client.api_key or client.auth_token or client.credentials:
        return client
    return None
