"""Reads what Google says in a 429 (quota) answer.

The body follows Google's error format (verified against a real answer on 20 December 2026): a
`QuotaFailure` detail whose `quotaId` names the window (for example
`EmbedContentRequestsPerDayPerProjectPerModel-FreeTier`) and whose `quotaValue` is the limit, and a
`RetryInfo` detail whose `retryDelay` is a duration such as "19096s". Anything missing stays
unknown. The body holds no key and no text of ours.
"""

import json
import math
from typing import Any

from kb_api.embeddings.errors import LimitInfo

MAX_BODY_BYTES = 65_536


def parse_limit(body: bytes, retry_header: float | None = None) -> LimitInfo:
    """The window, size and wait Google reported, from the 429 body (and the Retry-After header)."""
    window: str = "other"
    limit: int | None = None
    retry_after = retry_header
    try:
        data: Any = json.loads(body[:MAX_BODY_BYTES])
    except ValueError:
        data = None
    error = data.get("error") if isinstance(data, dict) else None
    details = error.get("details") if isinstance(error, dict) else None
    for detail in details if isinstance(details, list) else []:
        if not isinstance(detail, dict):
            continue
        kind = detail.get("@type")
        if isinstance(kind, str) and kind.endswith("QuotaFailure"):
            violations = detail.get("violations")
            for violation in violations[:1] if isinstance(violations, list) else []:
                if not isinstance(violation, dict):
                    continue
                window = _window(violation.get("quotaId"))
                limit = _whole(violation.get("quotaValue"))
        elif isinstance(kind, str) and kind.endswith("RetryInfo"):
            delay = _seconds(detail.get("retryDelay"))
            if delay is not None:
                retry_after = delay
    return LimitInfo(window=window, limit=limit, retry_after=retry_after)  # type: ignore[arg-type]


def _window(quota_id: object) -> str:
    text = quota_id if isinstance(quota_id, str) else ""
    if "PerDay" in text or "Daily" in text:
        return "day"
    if "PerMinute" in text:
        return "minute"
    return "other"


def _whole(value: object) -> int | None:
    try:
        number = int(str(value))
    except ValueError:
        return None
    return number if number > 0 else None


def _seconds(value: object) -> float | None:
    """A protobuf duration like "19096s" or "0.5s"."""
    if not isinstance(value, str) or not value.endswith("s"):
        return None
    try:
        seconds = float(value[:-1])
    except ValueError:
        return None
    return seconds if math.isfinite(seconds) and seconds >= 0 else None
