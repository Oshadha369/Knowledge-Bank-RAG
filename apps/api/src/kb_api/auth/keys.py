"""The public keys that sign Supabase tokens, fetched from the project's key list (JWKS).

Supabase asks that an application not keep the list longer than a few minutes, so a key that has
been replaced stops being trusted soon. A token that names a key we do not know triggers one new
fetch, but never more than one every `MIN_REFETCH_SECONDS`, so someone sending made-up key names
cannot make the server fetch the list over and over.
"""

import asyncio
import json
import logging
import time
import urllib.parse
import urllib.request
from collections.abc import Callable
from typing import Any

import jwt

log = logging.getLogger("kb_api.auth")

CACHE_SECONDS = 300
MIN_REFETCH_SECONDS = 30
# If the list cannot be fetched for this long, the keys are dropped: a revoked key must not stay
# trusted just because Supabase could not be reached.
MAX_STALE_SECONDS = 3600
MAX_BYTES = 64 * 1024
TIMEOUT_SECONDS = 5

Fetch = Callable[[], bytes]


class KeysUnavailable(Exception):
    """The key list could not be fetched or read. The token is not judged either way."""


def fetch_over_https(url: str) -> Fetch:
    def fetch() -> bytes:
        parts = urllib.parse.urlsplit(url)
        local = parts.scheme == "http" and parts.hostname in {"localhost", "127.0.0.1"}
        if parts.scheme != "https" and not local:
            raise KeysUnavailable("the key list must be on https")
        request = urllib.request.Request(url, headers={"Accept": "application/json"})  # noqa: S310 - scheme checked above
        # Redirects are refused below, so the answer comes from the address we meant.
        with _opener.open(request, timeout=TIMEOUT_SECONDS) as response:
            data: bytes = response.read(MAX_BYTES + 1)
        if len(data) > MAX_BYTES:
            raise KeysUnavailable("the key list is too large")
        return data

    return fetch


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_: Any, **__: Any) -> None:
        return None


_opener = urllib.request.build_opener(_NoRedirect)


class KeySet:
    def __init__(self, fetch: Fetch, clock: Callable[[], float] = time.monotonic) -> None:
        self._fetch = fetch
        self._clock = clock
        self._keys: dict[str, jwt.PyJWK] = {}
        self._fetched_at: float | None = None
        self._good_at: float | None = None
        self._down = False
        self._next_try = 0.0  # after a failed fetch, no new try before this time
        self._lock = asyncio.Lock()

    async def get(self, kid: str) -> jwt.PyJWK | None:
        """The key with this name, or None if the project has no such key."""
        async with self._lock:
            stale = self._fetched_at is None or self._clock() - self._fetched_at >= CACHE_SECONDS
            waited = self._clock() >= self._next_try
            if waited and (stale or (kid not in self._keys and self._can_refetch())):
                await self._refresh()
            if self._down and not self._keys:
                # Still waiting out the pause after a failed fetch: say so, do not fetch again.
                raise KeysUnavailable
            return self._keys.get(kid)

    def _can_refetch(self) -> bool:
        return self._fetched_at is None or self._clock() - self._fetched_at >= MIN_REFETCH_SECONDS

    async def _refresh(self) -> None:
        try:
            data = await asyncio.to_thread(self._fetch)
            items = json.loads(data)["keys"]
            if not isinstance(items, list) or not all(isinstance(item, dict) for item in items):
                raise ValueError("the key list is not a list of keys")
            keys: dict[str, jwt.PyJWK] = {}
            for item in items:
                # Asymmetric signing keys only. One unusable key must not stop the others.
                if not item.get("kid") or item.get("kty") not in {"EC", "RSA"}:
                    continue
                if item.get("use", "sig") != "sig":
                    continue
                try:
                    keys[str(item["kid"])] = jwt.PyJWK(item)
                except (jwt.PyJWTError, ValueError, KeyError, TypeError):
                    log.warning("skipped an unusable signing key")
        except (
            OSError,
            ValueError,
            KeyError,
            TypeError,
            KeysUnavailable,
            jwt.PyJWTError,
        ) as problem:
            # Keep trusting the keys we have until they are replaced; say why only by type.
            log.warning(
                "could not refresh the signing keys", extra={"reason": type(problem).__name__}
            )
            if self._good_at is None or self._clock() - self._good_at >= MAX_STALE_SECONDS:
                self._keys = {}
                self._down = True
                self._next_try = self._clock() + MIN_REFETCH_SECONDS
                raise KeysUnavailable from None
            # Count the failed try, so a broken key list is not hit on every request.
            self._next_try = self._clock() + MIN_REFETCH_SECONDS
            return
        self._keys = keys
        self._down = False
        self._next_try = 0.0
        self._fetched_at = self._good_at = self._clock()
