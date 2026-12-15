"""The id that ties a response, its error body and its log lines together."""

import re
from contextvars import ContextVar
from uuid import uuid4

HEADER = "X-Request-ID"
_request_id: ContextVar[str] = ContextVar("request_id", default="-")

# A caller may send its own id. Only plain, short ones are kept, so a log line cannot be forged.
_SAFE = re.compile(r"^[A-Za-z0-9._-]{8,64}$")


def new_request_id(offered: str | None) -> str:
    return offered if offered is not None and _SAFE.fullmatch(offered) else uuid4().hex


def set_request_id(value: str) -> None:
    _request_id.set(value)


def current_request_id() -> str:
    return _request_id.get()
