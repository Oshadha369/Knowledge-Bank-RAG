"""The connection pool, and sessions that act for one signed-in person."""

import re
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)


def async_url(url: str) -> str:
    """The same address, for the asyncpg driver."""
    return re.sub(r"^postgres(ql)?://", "postgresql+asyncpg://", url, count=1)


def create_engine(url: str) -> AsyncEngine:
    # hide_parameters: a failed insert must not copy a person's text into an error or a log.
    # The pool opens connections only when first used, so starting the server needs no database.
    return create_async_engine(async_url(url), pool_pre_ping=True, hide_parameters=True)


def session_factory(engine: AsyncEngine) -> async_sessionmaker[AsyncSession]:
    return async_sessionmaker(engine, expire_on_commit=False)


@asynccontextmanager
async def user_session(
    factory: async_sessionmaker[AsyncSession], user_id: UUID
) -> AsyncIterator[AsyncSession]:
    """One transaction in which the database sees only `user_id`'s rows.

    The id is set for this transaction only (the `true` below), so it cannot leak to the next person
    who is handed the same pooled connection. The id must come from the verified sign-in token,
    never from the request body. Commits when the block ends, rolls back if it raises.
    """
    async with factory() as session, session.begin():
        await session.execute(
            text("SELECT set_config('app.user_id', :user_id, true)"), {"user_id": str(user_id)}
        )
        yield session
