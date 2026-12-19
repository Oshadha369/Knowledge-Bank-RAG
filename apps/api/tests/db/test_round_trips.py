"""How many times a request goes to the database and back (BE-10).

Every trip costs a full network round trip, so on a hosted database (tens to hundreds of
milliseconds away) the number of trips is the speed of the app. These tests fix it, so a later
change cannot quietly add trips again.
"""

import uuid

import asyncpg
import pytest
from sqlalchemy import event, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from kb_api.auth.tokens import Principal
from kb_api.db.engine import create_engine, session_factory, user_session
from kb_api.db.profiles import ensure_profile
from tests.conftest import Database

pytestmark = pytest.mark.anyio


def person() -> Principal:
    return Principal(user_id=uuid.uuid4(), email="p@example.com", display_name="P")


def count_statements(factory: async_sessionmaker[AsyncSession]) -> list[str]:
    seen: list[str] = []

    def record(_c: object, _cur: object, statement: str, *_rest: object) -> None:
        seen.append(statement)

    assert factory.kw["bind"] is not None
    event.listen(factory.kw["bind"].sync_engine, "before_cursor_execute", record)
    return seen


async def test_a_signed_in_request_needs_three_statements(
    app: async_sessionmaker[AsyncSession],
) -> None:
    seen = count_statements(app)
    who = person()
    async with user_session(app, who.user_id) as session:
        await ensure_profile(session, who)
        await session.execute(text("SELECT 1"))
    # who the person is, the profile check (one statement for all of it), the request's own query
    assert len(seen) == 3


async def test_a_connection_in_steady_use_is_not_tested_before_each_request(
    database: Database,
) -> None:
    engine = create_engine(database.app_url, ping_after_seconds=60)
    pings: list[int] = []
    original = engine.sync_engine.dialect.do_ping

    def counting(connection: object) -> bool:
        pings.append(1)
        return bool(original(connection))  # type: ignore[arg-type]

    engine.sync_engine.dialect.do_ping = counting  # type: ignore[method-assign]
    try:
        factory = session_factory(engine)
        for _ in range(3):
            async with user_session(factory, uuid.uuid4()) as session:
                await session.execute(text("SELECT 1"))
        assert pings == []
    finally:
        await engine.dispose()


async def test_a_connection_the_server_dropped_while_idle_is_replaced(
    database: Database,
) -> None:
    # ping_after_seconds=0: every checkout tests the connection, as the old behaviour did
    engine = create_engine(database.app_url, ping_after_seconds=0)
    try:
        factory = session_factory(engine)
        async with user_session(factory, uuid.uuid4()) as session:
            await session.execute(text("SELECT 1"))
        owner = await asyncpg.connect(database.owner_url)
        try:
            await owner.execute(
                "SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
                "WHERE usename = $1 AND pid <> pg_backend_pid()",
                database.role,
            )
        finally:
            await owner.close()
        async with user_session(factory, uuid.uuid4()) as session:
            assert (await session.execute(text("SELECT 1"))).scalar_one() == 1
    finally:
        await engine.dispose()
