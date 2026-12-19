"""Error tracking with Sentry (BE-10, DESIGN.md P-18, D-64).

Off unless `KB_SENTRY_DSN` is set. When on, it sends the error and where in our code it happened,
and nothing about the person or what they typed: no user, cookies, headers, request body, query
text, database values or local variables; email addresses and sign-in tokens that end up inside an
error message are replaced. Document and chat text is never in a request body we send, because
request bodies are not sent at all.
"""

import logging
import re
from typing import Any

import sentry_sdk

from kb_api.config import Settings

log = logging.getLogger("kb_api")

EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
# Sign-in tokens (three base64url parts) and long opaque secrets such as keys.
TOKEN = re.compile(r"\beyJ[\w-]+\.[\w-]+\.[\w-]+\b")
SECRET = re.compile(r"\b(?:sk|sb_secret|sb_publishable|AIza)[\w-]{10,}\b")
# What survives of the web request: where it went, not what it carried.
KEPT_REQUEST_FIELDS = ("method", "url")


def clean_text(value: str) -> str:
    for pattern, label in ((TOKEN, "[token]"), (SECRET, "[key]"), (EMAIL, "[email]")):
        value = pattern.sub(label, value)
    return value


def _clean(value: Any) -> Any:
    if isinstance(value, str):
        return clean_text(value)
    if isinstance(value, list):
        return [_clean(item) for item in value]
    if isinstance(value, dict):
        return {key: _clean(item) for key, item in value.items()}
    return value


def scrub_event(event: Any, _hint: Any = None) -> Any:
    """Last line of defence, run on every event just before it is sent."""
    for field in ("user", "server_name", "extra", "contexts_user"):
        event.pop(field, None)
    request = event.get("request")
    if isinstance(request, dict):
        url = request.get("url")
        kept = {name: request[name] for name in KEPT_REQUEST_FIELDS if name in request}
        if isinstance(url, str):
            kept["url"] = url.split("?", 1)[0].split("#", 1)[0]
        event["request"] = kept
    for field in ("exception", "logentry", "message", "breadcrumbs", "tags", "transaction"):
        if field in event:
            event[field] = _clean(event[field])
    # Variables of running code can hold anything: they are never sent.
    for entry in (event.get("exception") or {}).get("values", []):
        for frame in (entry.get("stacktrace") or {}).get("frames", []):
            frame.pop("vars", None)
    return event


def configure_error_tracking(settings: Settings, *, transport: Any = None) -> bool:
    """Starts Sentry if an address was given. Returns whether it is on. `transport` is for tests."""
    dsn = settings.sentry_dsn.get_secret_value().strip() if settings.sentry_dsn else ""
    if not dsn:
        return False
    sentry_sdk.init(
        dsn=dsn,
        environment=settings.sentry_environment,
        release=settings.sentry_release,
        # Errors only: no performance traces, which would carry every request's path and timing.
        traces_sample_rate=0.0,
        max_request_body_size="never",
        data_collection={
            "user_info": False,
            "cookies": {"mode": "off"},
            "http_headers": {"request": {"mode": "off"}},
            "http_bodies": [],
            "url_query_params": {"mode": "off"},
            "database_query_data": False,
            "queues": False,
            "stack_frame_variables": False,
        },
        transport=transport,
        before_send=scrub_event,
        before_breadcrumb=lambda crumb, _hint: _clean(crumb),
    )
    log.info("error tracking is on", extra={"environment": settings.sentry_environment})
    return True
