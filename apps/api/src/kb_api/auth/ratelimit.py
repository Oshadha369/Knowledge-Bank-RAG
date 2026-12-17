"""Counts requests in Valkey, one counter per person per minute."""

import logging
import math
import time
from collections.abc import Callable

from valkey.asyncio import Valkey
from valkey.exceptions import ValkeyError

from kb_api.errors import ApiError

log = logging.getLogger("kb_api.ratelimit")

WINDOW_SECONDS = 60
# The counter outlives its minute a little, then Valkey removes it.
KEY_SECONDS = WINDOW_SECONDS * 2


class RateLimiter:
    """A fixed one-minute window. Simple, and a burst across a minute's edge is accepted."""

    def __init__(self, client: Valkey, clock: Callable[[], float] = time.time) -> None:
        self._client = client
        self._clock = clock

    async def hit(self, who: str, limit: int) -> None:
        """Counts one request by `who`. Raises 429, with Retry-After, past the minute's limit.

        If Valkey cannot be reached the request is let through and a warning is logged: a broken
        counter must not lock everybody out. (Signing in is still checked on every request.)
        """
        now = self._clock()
        window = int(now // WINDOW_SECONDS)
        key = f"kb:rate:{who}:{window}"
        try:
            async with self._client.pipeline(transaction=True) as pipe:
                pipe.incr(key)
                pipe.expire(key, KEY_SECONDS)
                count = int((await pipe.execute())[0])
        except (ValkeyError, OSError, TimeoutError) as problem:
            log.warning("request counter unavailable", extra={"reason": type(problem).__name__})
            return
        if count > limit:
            wait = max(1, math.ceil((window + 1) * WINDOW_SECONDS - now))
            raise ApiError(
                429,
                "rate_limited",
                "You are going a little fast. Please wait a moment and try again.",
                headers={"Retry-After": str(wait)},
            )
