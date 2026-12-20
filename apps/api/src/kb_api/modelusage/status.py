"""Turns what is on record into the answer for the usage page. Pure: no I/O, easy to test.

Rules (the owner's decision, 20 December 2026): a remaining percentage is shown only when Google
has told us the size of the daily allowance, and it is then *counted by this app* (requests Google
accepted today, against that size). If Google said the allowance is used up, the remaining part is
zero whatever our own count says, because the key may be used elsewhere too. Without a reported
size there is no percentage."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel

from kb_api.modelusage.clock import ZONE_NAME, next_reset
from kb_api.modelusage.recorder import RawUsage

Status = Literal["available", "busy", "daily_limit_reached", "unknown"]


class ModelStatus(BaseModel):
    model: str
    purpose: Literal["embeddings", "answers"]
    provider: Literal["gemini", "fake"]
    status: Status
    requests_today: int | None
    daily_limit: int | None
    remaining: int | None
    remaining_percent: float | None
    percent_basis: Literal["counted_by_app"] | None
    resets_at: datetime | None
    reset_source: Literal["reported_by_provider", "documented_schedule"] | None
    reset_zone: str | None
    last_success_at: datetime | None
    message: str


class ModelStatusReport(BaseModel):
    generated_at: datetime
    models: list[ModelStatus]


PRACTICE = "This server uses a built-in practice model, so there is no usage to show."
UNREADABLE = "Usage information is not available right now."
IDLE = "Nothing has been recorded yet today."
FINE = "Working normally."
BUSY = "The model asked us to slow down for a moment. It should work again shortly."
DAILY = "Today's allowance for this model is used up. It will work again after the reset."


def build_status(
    *,
    model: str,
    purpose: Literal["embeddings", "answers"],
    provider: Literal["gemini", "fake"],
    raw: RawUsage,
    now: datetime,
) -> ModelStatus:
    if provider == "fake":
        return _blank(model, purpose, provider, "unknown", PRACTICE)
    if not raw.readable:
        return _blank(model, purpose, provider, "unknown", UNREADABLE)

    limit = raw.active_limit
    status: Status
    if limit is not None and limit.window == "day":
        status, message = "daily_limit_reached", DAILY
    elif limit is not None:
        status, message = "busy", BUSY
    elif raw.last_success_at is not None or (raw.requests_today or 0) > 0:
        status, message = "available", FINE
    else:
        status, message = "unknown", IDLE

    daily_limit = limit.limit if limit is not None and limit.window == "day" else None
    daily_limit = daily_limit or raw.daily_limit
    remaining: int | None = None
    percent: float | None = None
    if status == "daily_limit_reached":
        remaining, percent = 0, 0.0
    elif daily_limit and raw.requests_today is not None:
        remaining = max(0, daily_limit - raw.requests_today)
        percent = round(100 * remaining / daily_limit, 1)

    if limit is not None:
        resets_at, source, zone = limit.reset_at, "reported_by_provider", None
    else:
        resets_at, source, zone = next_reset(now), "documented_schedule", ZONE_NAME
    return ModelStatus(
        model=model,
        purpose=purpose,
        provider=provider,
        status=status,
        requests_today=raw.requests_today,
        daily_limit=daily_limit,
        remaining=remaining,
        remaining_percent=percent,
        percent_basis="counted_by_app" if percent is not None else None,
        resets_at=resets_at,
        reset_source=source,
        reset_zone=zone,
        last_success_at=raw.last_success_at,
        message=message,
    )


def _blank(
    model: str,
    purpose: Literal["embeddings", "answers"],
    provider: Literal["gemini", "fake"],
    status: Status,
    message: str,
) -> ModelStatus:
    return ModelStatus(
        model=model,
        purpose=purpose,
        provider=provider,
        status=status,
        requests_today=None,
        daily_limit=None,
        remaining=None,
        remaining_percent=None,
        percent_basis=None,
        resets_at=None,
        reset_source=None,
        reset_zone=None,
        last_success_at=None,
        message=message,
    )
