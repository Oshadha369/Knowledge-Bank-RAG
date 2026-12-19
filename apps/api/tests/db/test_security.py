"""Cross-user access fails in the database itself, as the application role."""

import uuid

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError, IntegrityError, ProgrammingError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from kb_api.db.engine import user_session
from tests.conftest import Database, Seed, vector

pytestmark = pytest.mark.anyio

Factory = async_sessionmaker[AsyncSession]
RECTS = '[{"x": 0, "y": 0, "w": 1, "h": 1}]'

# Every table, and a query that counts the rows of one person that are reachable in it.
TABLES = [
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
]


async def count(session: AsyncSession, table: str) -> int:
    return int((await session.execute(text(f"SELECT count(*) FROM {table}"))).scalar_one())  # noqa: S608


async def two_people(
    seed: Seed,
) -> tuple[uuid.UUID, uuid.UUID, dict[str, uuid.UUID], dict[str, uuid.UUID]]:
    ann, ben = await seed.person(), await seed.person()
    return ann, ben, await seed.everything(ann), await seed.everything(ben)


@pytest.mark.parametrize("table", TABLES)
async def test_a_person_sees_only_their_own_rows(app: Factory, seed: Seed, table: str) -> None:
    ann, ben, _, _ = await two_people(seed)
    async with user_session(app, ann) as session:
        assert await count(session, table) == 1
    async with user_session(app, ben) as session:
        assert await count(session, table) == 1


@pytest.mark.parametrize("table", TABLES)
async def test_nobody_is_signed_in_means_nothing_is_visible(
    app: Factory, seed: Seed, table: str
) -> None:
    await two_people(seed)
    async with app() as session, session.begin():
        assert await count(session, table) == 0


async def test_a_blank_id_means_nothing_is_visible(app: Factory, seed: Seed) -> None:
    await two_people(seed)
    async with app() as session, session.begin():
        await session.execute(text("SELECT set_config('app.user_id', '', true)"))
        assert await count(session, "documents") == 0


async def test_someone_else_s_rows_cannot_be_changed_or_deleted(app: Factory, seed: Seed) -> None:
    ann, ben, _, theirs = await two_people(seed)
    async with user_session(app, ann) as session:
        renamed = await session.execute(
            text("UPDATE documents SET name = 'mine now' WHERE id = :id"),
            {"id": theirs["document"]},
        )
        deleted = await session.execute(
            text("DELETE FROM shelves WHERE id = :id"), {"id": theirs["shelf"]}
        )
        assert renamed.rowcount == 0
        assert deleted.rowcount == 0
    async with user_session(app, ben) as session:
        assert await count(session, "shelves") == 1
        name = (await session.execute(text("SELECT name FROM documents"))).scalar_one()
        assert name == "Cells"


async def test_a_row_cannot_be_written_for_someone_else(app: Factory, seed: Seed) -> None:
    ann, ben = await seed.person(), await seed.person()
    async with user_session(app, ann) as session:
        with pytest.raises(DBAPIError, match="row-level security"):
            await session.execute(
                text(
                    "INSERT INTO shelves (user_id, name, color, icon, position) "
                    "VALUES (:ben, 'Planted', 'red', 'book', 0)"
                ),
                {"ben": ben},
            )


async def test_a_row_cannot_be_handed_to_someone_else(app: Factory, seed: Seed) -> None:
    ann, ben, mine, _ = await two_people(seed)
    async with user_session(app, ann) as session:
        with pytest.raises(DBAPIError, match="row-level security"):
            await session.execute(
                text("UPDATE chats SET user_id = :ben WHERE id = :id"),
                {"ben": ben, "id": mine["chat"]},
            )


async def test_a_book_cannot_be_put_on_someone_else_s_shelf(app: Factory, seed: Seed) -> None:
    ann, _, _, theirs = await two_people(seed)
    async with user_session(app, ann) as session:
        with pytest.raises(IntegrityError):  # the shelf is not hers: no such shelf for her id
            await session.execute(
                text(
                    "INSERT INTO documents (user_id, shelf_id, name, original_filename, mime_type, "
                    "size_bytes, storage_key) VALUES (:ann, :shelf, 'x', 'x.pdf', 'application/pdf', 1, 'k')"
                ),
                {"ann": ann, "shelf": theirs["shelf"]},
            )


async def test_text_cannot_be_attached_to_someone_else_s_book(app: Factory, seed: Seed) -> None:
    """Even with her own id on the row, the book must be hers: the pair is checked together."""
    ann, _, _, theirs = await two_people(seed)
    attempts = {
        "chunk": (
            "INSERT INTO document_chunks (user_id, document_id, chunk_index, content, page_start, "
            "page_end, embedding, embedding_model) "
            "VALUES (:ann, :doc, 9, 'x', 1, 1, CAST(:v AS vector), 'm')"
        ),
        "highlight": (
            "INSERT INTO highlights (user_id, document_id, page, rects, color) "
            "VALUES (:ann, :doc, 1, CAST(:rects AS jsonb), 'yellow')"
        ),
        "bookmark": "INSERT INTO bookmarks (user_id, document_id, page) VALUES (:ann, :doc, 7)",
        "note": "INSERT INTO notes (user_id, document_id, content) VALUES (:ann, :doc, 'x')",
    }
    for name, sql in attempts.items():
        async with user_session(app, ann) as session:
            with pytest.raises(IntegrityError):
                await session.execute(
                    text(sql),
                    {"ann": ann, "doc": theirs["document"], "v": vector(1), "rects": RECTS},
                )
        assert name  # the loop variable names the case in a failure


async def test_a_job_cannot_be_started_on_someone_else_s_book(app: Factory, seed: Seed) -> None:
    ann, _, _, theirs = await two_people(seed)
    async with user_session(app, ann) as session:
        with pytest.raises(DBAPIError, match="row-level security"):
            await session.execute(
                text("INSERT INTO ingestion_jobs (document_id) VALUES (:doc)"),
                {"doc": theirs["document"]},
            )


async def test_a_message_cannot_be_added_to_someone_else_s_chat(app: Factory, seed: Seed) -> None:
    ann, _, _, theirs = await two_people(seed)
    async with user_session(app, ann) as session:
        with pytest.raises(DBAPIError, match="row-level security"):
            await session.execute(
                text("INSERT INTO messages (chat_id, role, content) VALUES (:chat, 'user', 'hi')"),
                {"chat": theirs["chat"]},
            )


async def test_someone_else_s_book_cannot_be_mentioned(app: Factory, seed: Seed) -> None:
    ann, _, mine, theirs = await two_people(seed)
    async with user_session(app, ann) as session:
        with pytest.raises(DBAPIError, match="row-level security"):
            await session.execute(
                text("INSERT INTO message_mentions (message_id, document_id) VALUES (:m, :d)"),
                {"m": mine["message"], "d": theirs["document"]},
            )


async def test_the_application_role_has_no_special_powers(app: Factory, database: Database) -> None:
    async with app() as session, session.begin():
        flags = (
            await session.execute(
                text(
                    "SELECT rolsuper, rolbypassrls, rolcreaterole, rolcreatedb "
                    "FROM pg_roles WHERE rolname = current_user"
                )
            )
        ).one()
        assert tuple(flags) == (False, False, False, False)
        who = (await session.execute(text("SELECT current_user"))).scalar_one()
        assert who == database.role
    for statement in ("CREATE TABLE sneaky (id int)", "TRUNCATE documents", "DROP TABLE shelves"):
        async with app() as session, session.begin():
            with pytest.raises(ProgrammingError, match=r"permission denied|must be owner"):
                await session.execute(text(statement))


async def test_the_id_is_forgotten_when_the_transaction_ends(
    seed: Seed, database: Database
) -> None:
    """One pooled connection, used for Ann and then for nobody: nothing is left over."""
    from kb_api.db.engine import create_engine, session_factory

    ann = await seed.person()
    await seed.everything(ann)
    engine = create_engine(database.app_url)
    engine.sync_engine.pool._max_overflow = 0
    factory = session_factory(engine)
    try:
        async with user_session(factory, ann) as session:
            assert await count(session, "documents") == 1
        async with factory() as session, session.begin():
            assert (
                await session.execute(text("SELECT current_setting('app.user_id', true)"))
            ).scalar() in (
                "",
                None,
            )
            assert await count(session, "documents") == 0
    finally:
        await engine.dispose()


async def test_a_failed_block_is_rolled_back(app: Factory, seed: Seed) -> None:
    ann = await seed.person()
    with pytest.raises(RuntimeError, match="stop"):
        async with user_session(app, ann) as session:
            await session.execute(
                text(
                    "INSERT INTO shelves (user_id, name, color, icon, position) "
                    "VALUES (:ann, 'Half done', 'red', 'book', 0)"
                ),
                {"ann": ann},
            )
            raise RuntimeError("stop")
    async with user_session(app, ann) as session:
        assert await count(session, "shelves") == 0
