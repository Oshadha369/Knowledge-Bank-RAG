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


async def _chunk_setup(url: str) -> None:
    connection = await asyncpg.connect(url)
    try:
        await connection.execute(
            """
            INSERT INTO profiles (id) VALUES ('11111111-1111-1111-1111-111111111111');
            INSERT INTO shelves (id, user_id, name, color, icon, position)
              VALUES ('22222222-2222-2222-2222-222222222222',
                      '11111111-1111-1111-1111-111111111111', 's', 'red', 'book', 0);
            INSERT INTO documents (id, user_id, shelf_id, name, original_filename, mime_type,
                                   size_bytes, storage_key)
              VALUES ('33333333-3333-3333-3333-333333333333',
                      '11111111-1111-1111-1111-111111111111',
                      '22222222-2222-2222-2222-222222222222', 'd', 'd.pdf', 'application/pdf',
                      1, 'k');
            """
        )
    finally:
        await connection.close()


async def _add_chunk(url: str, *, embedded: bool) -> None:
    connection = await asyncpg.connect(url)
    try:
        vector = "[" + ",".join(["0"] * 768) + "]"
        await connection.execute(
            "INSERT INTO document_chunks (user_id, document_id, chunk_index, content, page_start,"
            " page_end, embedding, embedding_model) VALUES ("
            "'11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333',"
            " $1, 'text', 1, 1, $2, $3)",
            1 if embedded else 0,
            vector if embedded else None,
            "m" if embedded else None,
        )
    finally:
        await connection.close()


async def test_passages_may_wait_for_their_vector_but_only_as_a_pair(
    fresh_database: Database,
) -> None:
    db = fresh_database
    await migrate_in_test(db, "0001")
    await _chunk_setup(db.owner_url)
    with pytest.raises(asyncpg.NotNullViolationError):
        await _add_chunk(db.owner_url, embedded=False)  # the first schema needs a vector at once

    await migrate_in_test(db, "head")
    await _add_chunk(db.owner_url, embedded=False)
    await _add_chunk(db.owner_url, embedded=True)
    connection = await asyncpg.connect(db.owner_url)
    try:
        with pytest.raises(asyncpg.CheckViolationError):  # a vector with no model, or the reverse
            await connection.execute(
                "UPDATE document_chunks SET embedding_model = 'm' WHERE embedding IS NULL"
            )
    finally:
        await connection.close()

    await migrate_in_test(db, "0001", up=False)  # stepping back drops what has no vector
    left = await names(db.owner_url, "SELECT content FROM document_chunks")
    assert left == {"text"}
    connection = await asyncpg.connect(db.owner_url)
    try:
        assert await connection.fetchval("SELECT count(*) FROM document_chunks") == 1
    finally:
        await connection.close()


async def test_the_app_role_ends_a_forgotten_transaction(fresh_database: Database) -> None:
    db = fresh_database
    sql = (
        "SELECT s.setconfig FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole "
        "WHERE r.rolname = $1"
    )
    await migrate_in_test(db, "head")
    connection = await asyncpg.connect(db.owner_url)
    try:
        assert await connection.fetchval(sql, db.role) == [
            "idle_in_transaction_session_timeout=60s"
        ]
    finally:
        await connection.close()
    # And it is what a connection of the role really gets.
    app = await asyncpg.connect(db.app_url)
    try:
        assert await app.fetchval("SHOW idle_in_transaction_session_timeout") == "1min"
    finally:
        await app.close()

    await migrate_in_test(db, "0002", up=False)
    connection = await asyncpg.connect(db.owner_url)
    try:
        assert await connection.fetchval(sql, db.role) is None
    finally:
        await connection.close()
