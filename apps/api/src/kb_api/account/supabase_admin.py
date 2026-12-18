"""Removing a person's sign-in record at Supabase (its admin API).

This needs the project's service-role key, which can do anything to the project's users, so it is
optional: without it the account's data is still deleted, but the login stays (D-60). The key is
read only here, never logged, and sent only to the project's own address.
"""

import asyncio
import logging
import urllib.error
import urllib.request
from typing import Any, Protocol
from uuid import UUID

log = logging.getLogger("kb_api.account")
TIMEOUT_SECONDS = 10


class AuthAdminUnavailable(Exception):
    """Supabase could not be asked, or refused. The person may try again."""


class AuthAdmin(Protocol):
    async def delete_user(self, user_id: UUID) -> None: ...


class _NoRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_: Any, **__: Any) -> None:
        return None  # the key must never follow a redirect to another host


_OPENER = urllib.request.build_opener(_NoRedirects)


class SupabaseAdmin:
    def __init__(self, project_url: str, service_key: str) -> None:
        self._base = project_url.rstrip("/")
        self._key = service_key.strip()

    def _delete(self, user_id: UUID) -> None:
        request = urllib.request.Request(  # noqa: S310 - https or localhost, checked by settings
            f"{self._base}/auth/v1/admin/users/{user_id}",
            method="DELETE",
            headers={"apikey": self._key, "Authorization": f"Bearer {self._key}"},
        )
        try:
            with _OPENER.open(request, timeout=TIMEOUT_SECONDS):
                return
        except urllib.error.HTTPError as problem:
            problem.close()  # an error answer holds the connection until it is closed
            if problem.code == 404:
                return  # already gone: what was wanted
            log.warning("Supabase refused to delete a user", extra={"status": problem.code})
            raise AuthAdminUnavailable from None
        except Exception:
            log.warning("Supabase could not be reached to delete a user")
            raise AuthAdminUnavailable from None

    async def delete_user(self, user_id: UUID) -> None:
        await asyncio.to_thread(self._delete, user_id)


class NoAdmin:
    """No service key is set: the login is left alone."""

    async def delete_user(self, user_id: UUID) -> None:
        log.info("no Supabase admin key: the login of a deleted account stays")
