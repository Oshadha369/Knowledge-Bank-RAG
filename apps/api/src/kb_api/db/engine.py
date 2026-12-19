"""The connection pool, and sessions that act for one signed-in person."""

import re
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from uuid import UUID

from sqlalchemy import event, exc, text
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)


def async_url(url: str) -> str:
    """The same address, for the asyncpg driver."""
    return re.sub(r"^postgres(ql)?://", "postgresql+asyncpg://", url, count=1)


# A connection that was in use this recently is trusted without asking the database first.
PING_AFTER_SECONDS = 30.0
# Hosted poolers close connections that stay open for a long time.
RECYCLE_SECONDS = 1800


def create_engine(url: str, *, ping_after_seconds: float = PING_AFTER_SECONDS) -> AsyncEngine:
    """The engine every request uses.

    hide_parameters: a failed insert must not copy a person's text into an error or a log.
    The pool opens connections only when first used, so starting the server needs no database.

    A connection is tested before it is handed out only if it has been idle for a while (the usual
    way a connection dies). SQLAlchemy's `pool_pre_ping` tests it every time, which is one more
    full round trip to the database on every request: on a hosted database that is the cost of the
    whole request again. A connection that dies within seconds of its last use (the database
    restarting, say) fails the request that meets it; the pool then replaces the rest, so the
    next request works.
    """
    engine = create_async_engine(async_url(url), hide_parameters=True, pool_recycle=RECYCLE_SECONDS)
    sync_engine = engine.sync_engine

    @event.listens_for(sync_engine, "checkin")
    def remember_use(_connection: object, record: object) -> None:
        record.info["last_used"] = time.monotonic()  # type: ignore[attr-defined]

    @event.listens_for(sync_engine, "checkout")
    def test_if_idle(connection: object, record: object, _proxy: object) -> None:
        last_used = record.info.get("last_used")  # type: ignore[attr-defined]
        if last_used is None or time.monotonic() - last_used < ping_after_seconds:
            return
        try:
            alive = sync_engine.dialect.do_ping(connection)  # type: ignore[arg-type]
        except Exception:
            alive = False
        if not alive:
            raise exc.DisconnectionError("the database closed an idle connection")

    return engine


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
