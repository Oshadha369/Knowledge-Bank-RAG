import asyncpg
import pytest
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext

from kb_api.db.engine import create_engine
from kb_api.db.models import Base
from tests.conftest import Database, migrate_in_test

pytestmark = pytest.mark.anyio

TABLES = {
    "profiles",
    "shelves",
    "documents",
    "ingestion_jobs",
    "document_chunks",
    "highlights",
    "bookmarks",
    "notes",
    "reading_states",
    "chats",
    "messages",
    "message_mentions",
    "usage_events",
}


async def names(url: str, sql: str) -> set[str]:
    connection = await asyncpg.connect(url)
    try:
        return {row[0] for row in await connection.fetch(sql)}
    finally:
        await connection.close()


async def test_upgrade_creates_every_table_and_downgrade_removes_them(
    fresh_database: Database,
) -> None:
    db = fresh_database
    tables = "SELECT tablename FROM pg_tables WHERE schemaname = 'public'"
    types = "SELECT typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typtype = 'e'"
    functions = "SELECT proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND proname = 'app_user_id'"

    await migrate_in_test(db, "head")
    assert await names(db.owner_url, tables) >= TABLES
    assert await names(db.owner_url, functions) == {"app_user_id"}

    await migrate_in_test(db, "base", up=False)
    left = await names(db.owner_url, tables)
    assert left <= {"alembic_version"}
    assert await names(db.owner_url, types) == set()
    assert await names(db.owner_url, functions) == set()

    await migrate_in_test(db, "head")  # and up again: the downgrade left nothing in the way
    assert await names(db.owner_url, tables) >= TABLES


async def test_the_models_and_the_migration_describe_the_same_tables(
    fresh_database: Database,
) -> None:
    await migrate_in_test(fresh_database, "head")
    engine = create_engine(fresh_database.owner_url)
    try:
        async with engine.connect() as connection:
            differences = await connection.run_sync(
                lambda sync: compare_metadata(
                    MigrationContext.configure(sync, opts={"compare_type": True}), Base.metadata
                )
            )
    finally:
        await engine.dispose()
    assert differences == []
