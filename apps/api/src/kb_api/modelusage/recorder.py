"""Keeps the real numbers in Valkey, so the web server and the worker (separate processes) share
them. Everything here is best effort: a failure to record must never break a request, so every
call swallows its errors. The clients call it from their own threads, hence the plain (blocking)
Valkey client with short time limits."""

import json
import logging
import math
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from valkey import Valkey

from kb_api.embeddings.errors import LimitInfo
from kb_api.modelusage.clock import next_reset, pacific_day

log = logging.getLogger("kb_api.modelusage")

COUNT_KEEP = 2 * 24 * 3600  # a day's counter is kept a little past its day
OK_KEEP = 7 * 24 * 3600
DAILY_LIMIT_KEEP = 30 * 24 * 3600  # a limit's size is the plan's, not the day's
MIN_LIMIT_KEEP = 60


@dataclass(frozen=True)
class ActiveLimit:
    window: str
    limit: int | None
    reset_at: datetime
    seen_at: datetime


@dataclass(frozen=True)
class RawUsage:
    readable: bool  # False when Valkey could not be read: nothing below is then known
    requests_today: int | None
    last_success_at: datetime | None
    active_limit: ActiveLimit | None
    daily_limit: int | None  # the size Google last reported for the daily allowance


UNREADABLE = RawUsage(False, None, None, None, None)


def _key(model: str, part: str) -> str:
    return f"kb:usage:{model}:{part}"


def _time(value: object) -> datetime | None:
    try:
        parsed = datetime.fromisoformat(value.decode() if isinstance(value, bytes) else str(value))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=UTC)


class UsageRecorder:
    def __init__(
        self, client: Valkey, *, clock: Callable[[], datetime] = lambda: datetime.now(UTC)
    ) -> None:
        self._client = client
        self._clock = clock

    def succeeded(self, model: str) -> None:
        """A request the provider accepted: counts towards today."""
        now = self._clock()
        try:
            pipe = self._client.pipeline(transaction=False)
            count_key = _key(model, f"count:{pacific_day(now)}")
            pipe.incr(count_key)
            pipe.expire(count_key, COUNT_KEEP)
            pipe.set(_key(model, "ok"), now.isoformat(), ex=OK_KEEP)
            pipe.execute()  # type: ignore[no-untyped-call]
        except Exception:
            log.debug("could not record a model request", exc_info=True)

    def limited(self, model: str, info: LimitInfo) -> None:
        """The provider refused a request because of a limit; remembers what it said."""
        now = self._clock()
        try:
            if info.retry_after is not None:
                wait = timedelta(seconds=info.retry_after)
                reset_at = now + wait
            elif info.window == "day":
                reset_at = next_reset(now)
            else:
                reset_at = now + timedelta(seconds=MIN_LIMIT_KEEP)
            keep = max(MIN_LIMIT_KEEP, math.ceil((reset_at - now).total_seconds()))
            record: dict[str, Any] = {
                "window": info.window,
                "limit": info.limit,
                "reset_at": reset_at.isoformat(),
                "seen_at": now.isoformat(),
            }
            pipe = self._client.pipeline(transaction=False)
            pipe.set(_key(model, "limit"), json.dumps(record), ex=keep)
            if info.window == "day" and info.limit:
                pipe.set(_key(model, "daily_limit"), str(info.limit), ex=DAILY_LIMIT_KEEP)
            pipe.execute()  # type: ignore[no-untyped-call]
        except Exception:
            log.debug("could not record a model limit", exc_info=True)

    def read(self, model: str) -> RawUsage:
        """What is on record for a model. Never raises."""
        now = self._clock()
        try:
            pipe = self._client.pipeline(transaction=False)
            pipe.get(_key(model, f"count:{pacific_day(now)}"))
            pipe.get(_key(model, "ok"))
            pipe.get(_key(model, "limit"))
            pipe.get(_key(model, "daily_limit"))
            count, ok, limit_json, daily = pipe.execute()  # type: ignore[no-untyped-call]
        except Exception:
            log.debug("could not read model usage", exc_info=True)
            return UNREADABLE
        return RawUsage(
            readable=True,
            requests_today=_whole(count) or 0,
            last_success_at=_time(ok) if ok else None,
            active_limit=_active(limit_json, now),
            daily_limit=_whole(daily),
        )

    def close(self) -> None:
        try:
            self._client.close()  # type: ignore[no-untyped-call]
        except Exception:
            log.debug("could not close the usage connection", exc_info=True)


def _whole(value: object) -> int | None:
    if value is None:
        return None
    try:
        number = int(value.decode() if isinstance(value, bytes) else str(value))
    except ValueError:
        return None
    return number if number >= 0 else None


def _active(raw: object, now: datetime) -> ActiveLimit | None:
    if not raw:
        return None
    try:
        data = json.loads(raw.decode() if isinstance(raw, bytes) else str(raw))
        reset_at = _time(data["reset_at"])
        seen_at = _time(data["seen_at"])
        window = str(data["window"])
        limit = data.get("limit")
    except (ValueError, KeyError, TypeError):
        return None
    if reset_at is None or seen_at is None or reset_at <= now:
        return None
    return ActiveLimit(window, limit if isinstance(limit, int) else None, reset_at, seen_at)
