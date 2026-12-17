"""What every protected route uses: the signed-in person, and a database session for them.

    @router.get("/shelves")
    async def list_shelves(db: UserDb): ...

`UserDb` ends its transaction before the response is sent (`scope="function"`), so a failure at
commit becomes an error response. With FastAPI's default the person would be told "done" and the
failure would come afterwards, unseen. Always use `UserDb`, never `Depends(user_db)` alone.
"""

import logging
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Annotated

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from kb_api.auth.ratelimit import RateLimiter
from kb_api.auth.tokens import INVALID, MISSING, Principal, TokenVerifier
from kb_api.db.engine import user_session
from kb_api.db.profiles import ensure_profile

log = logging.getLogger("kb_api.auth")

# Before sign-in is checked, requests are counted by network address. Many people can share one
# address (an office, a school), so that limit is generous: it only slows down a flood.
ADDRESS_LIMIT_FACTOR = 10
MAX_TOKEN_CHARS = 8192


@dataclass(frozen=True)
class AuthServices:
    verifier: TokenVerifier
    limiter: RateLimiter
    per_minute: int


# Also what makes Swagger show an Authorize button, and the OpenAPI file list which routes need it.
bearer_scheme = HTTPBearer(scheme_name="bearerAuth", auto_error=False)


def _token(credentials: HTTPAuthorizationCredentials | None) -> str:
    if credentials is None or not credentials.credentials.strip():
        raise MISSING
    if len(credentials.credentials) > MAX_TOKEN_CHARS:
        raise INVALID
    return credentials.credentials.strip()


async def authenticated(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
) -> Principal:
    """The person making this request, or a 401. Counts the request against their limit."""
    services: AuthServices = request.app.state.auth
    address = request.client.host if request.client else "unknown"
    await services.limiter.hit(f"ip:{address}", services.per_minute * ADDRESS_LIMIT_FACTOR)
    principal = await services.verifier.verify(_token(credentials))
    await services.limiter.hit(f"user:{principal.user_id}", services.per_minute)
    return principal


CurrentUser = Annotated[Principal, Depends(authenticated)]


async def user_db(request: Request, who: CurrentUser) -> AsyncIterator[AsyncSession]:
    """A transaction in which the database shows only this person's rows."""
    async with user_session(request.app.state.database, who.user_id) as session:
        await ensure_profile(session, who)
        yield session


UserDb = Annotated[AsyncSession, Depends(user_db, scope="function")]
