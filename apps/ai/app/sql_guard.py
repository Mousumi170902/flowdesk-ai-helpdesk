"""A first check on the analyst's SQL before it reaches the database.

PostgreSQL enforces the real limits: the flowdesk_analyst role can only SELECT
from the reporting views, every query runs in a read-only transaction, and a
statement timeout applies. This check turns away unsafe SQL early, with a
message the model can act on.
"""

import re


class UnsafeSql(ValueError):
    """The SQL is not a single read-only query."""


_NOT_ALLOWED = re.compile(
    r"\b(insert|update|delete|merge|alter|drop|create|truncate|grant|revoke|copy|call|do|execute|"
    r"prepare|deallocate|set|reset|lock|vacuum|analyze|cluster|reindex|refresh|listen|notify|"
    r"unlisten|comment|discard|checkpoint|load|import|begin|commit|rollback|savepoint|into)\b",
    re.IGNORECASE,
)
_RISKY_FUNCTIONS = re.compile(
    r"\b(pg_sleep\w*|pg_read_\w+|pg_ls_\w+|pg_stat_file|lo_\w+|dblink\w*|set_config|current_setting|"
    r"pg_terminate_backend|pg_cancel_backend|query_to_xml\w*)\s*\(",
    re.IGNORECASE,
)
_DOLLAR_TAG = re.compile(r"\$([A-Za-z_]\w*)?\$")


def _code_only(sql: str) -> str:
    """Return the SQL with comments removed and quoted text emptied, so words inside them don't count."""
    out: list[str] = []
    i, n = 0, len(sql)
    while i < n:
        if sql.startswith("--", i):
            end = sql.find("\n", i)
            i = n if end == -1 else end
            continue
        if sql.startswith("/*", i):
            end = sql.find("*/", i + 2)
            if end == -1:
                raise UnsafeSql("Unclosed /* comment.")
            out.append(" ")
            i = end + 2
            continue
        char = sql[i]
        if char in "'\"":
            # E'...' strings allow backslash escapes; plain strings double the quote instead.
            backslashes = char == "'" and i > 0 and sql[i - 1] in "eE" and (i < 2 or not (sql[i - 2].isalnum() or sql[i - 2] == "_"))
            j = i + 1
            while True:
                if j >= n:
                    raise UnsafeSql("Unclosed quote.")
                if backslashes and sql[j] == "\\":
                    j += 2
                    continue
                if sql[j] == char:
                    if sql.startswith(char * 2, j):
                        j += 2
                        continue
                    break
                j += 1
            out.append(char * 2)
            i = j + 1
            continue
        if char == "$":
            tag = _DOLLAR_TAG.match(sql, i)
            if tag:
                end = sql.find(tag.group(0), tag.end())
                if end == -1:
                    raise UnsafeSql("Unclosed dollar-quoted string.")
                out.append("''")
                i = end + len(tag.group(0))
                continue
        out.append(char)
        i += 1
    return "".join(out)


def check_sql(sql: str) -> str:
    """Return the statement without a trailing semicolon, or raise UnsafeSql saying what to change."""
    statement = sql.strip()
    while statement.endswith(";"):
        statement = statement[:-1].rstrip()
    if not statement:
        raise UnsafeSql("The query is empty.")
    code = _code_only(statement)
    if ";" in code:
        raise UnsafeSql("Send one statement at a time.")
    if not re.match(r"\s*\(?\s*(select|with)\b", code, re.IGNORECASE):
        raise UnsafeSql("Only SELECT queries are allowed (WITH ... SELECT is fine).")
    if found := _NOT_ALLOWED.search(code):
        raise UnsafeSql(f"{found.group(1).upper()} is not allowed: the analyst can only read data.")
    if found := _RISKY_FUNCTIONS.search(code):
        raise UnsafeSql(f"{found.group(1)}() is not allowed.")
    return statement
