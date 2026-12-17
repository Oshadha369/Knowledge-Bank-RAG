"""What the tables guarantee: deletes that cascade, rules that hold, and the search columns."""

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from kb_api.db.engine import user_session
from tests.conftest import Seed, vector

pytestmark = pytest.mark.anyio

Factory = async_sessionmaker[AsyncSession]
EVERY_TABLE = [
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
RECTS = '[{"x": 0, "y": 0, "w": 1, "h": 1}]'


async def rows(seed: Seed, table: str) -> int:
    return int(await seed.db.fetchval(f"SELECT count(*) FROM {table}"))  # noqa: S608


async def test_deleting_a_person_removes_everything_of_theirs(seed: Seed) -> None:
    ann, ben = await seed.person(), await seed.person()
    await seed.everything(ann)
    await seed.everything(ben)
    await seed.db.execute("DELETE FROM profiles WHERE id = $1", ann)
    for table in EVERY_TABLE:
        assert await rows(seed, table) == 1, table  # only Ben's row is left


async def test_deleting_a_shelf_removes_its_books_and_what_hangs_on_them(
    app: Factory, seed: Seed
) -> None:
    ann = await seed.person()
    ids = await seed.everything(ann)
    async with user_session(app, ann) as session:
        await session.execute(text("DELETE FROM shelves WHERE id = :id"), {"id": ids["shelf"]})
    for table in (
        "documents",
        "ingestion_jobs",
        "document_chunks",
        "highlights",
        "bookmarks",
        "notes",
        "reading_states",
        "message_mentions",
    ):
        assert await rows(seed, table) == 0, table
    # The conversation is not part of the shelf, and it stays (D-23).
    assert await rows(seed, "chats") == 1
    assert await rows(seed, "messages") == 1


async def test_deleting_a_book_keeps_the_library_notes_and_the_conversation(
    app: Factory, seed: Seed
) -> None:
    ann = await seed.person()
    ids = await seed.everything(ann)
    await seed.db.execute(
        "INSERT INTO notes (user_id, content) VALUES ($1, 'about the whole library')", ann
    )
    async with user_session(app, ann) as session:
        await session.execute(text("DELETE FROM documents WHERE id = :id"), {"id": ids["document"]})
    assert await rows(seed, "document_chunks") == 0
    assert await rows(seed, "notes") == 1  # the library note; the one on the book went
    assert await rows(seed, "shelves") == 1
    assert await rows(seed, "messages") == 1


async def test_deleting_a_chat_removes_its_messages_and_mentions(app: Factory, seed: Seed) -> None:
    ann = await seed.person()
    ids = await seed.everything(ann)
    async with user_session(app, ann) as session:
        await session.execute(text("DELETE FROM chats WHERE id = :id"), {"id": ids["chat"]})
    assert await rows(seed, "messages") == 0
    assert await rows(seed, "message_mentions") == 0
    assert await rows(seed, "documents") == 1


async def test_two_people_may_use_the_same_shelf_name_but_one_person_may_not(
    app: Factory, seed: Seed
) -> None:
    ann, ben = await seed.person(), await seed.person()
    sql = text(
        "INSERT INTO shelves (user_id, name, color, icon, position) VALUES (:u, :n, 'red', 'book', 0)"
    )
    async with user_session(app, ann) as session:
        await session.execute(sql, {"u": ann, "n": "Biology"})
    async with user_session(app, ben) as session:
        await session.execute(sql, {"u": ben, "n": "Biology"})
    async with user_session(app, ann) as session:
        with pytest.raises(IntegrityError, match="shelves_user_name_key"):
            await session.execute(sql, {"u": ann, "n": "biology"})  # capitals do not matter


@pytest.mark.parametrize(
    ("table", "sql", "rule"),
    [
        (
            "shelves",
            "INSERT INTO shelves (user_id, name, color, icon, position) VALUES (:u, '', 'red', 'book', 0)",
            "shelves_name_length",
        ),
        (
            "shelves",
            "INSERT INTO shelves (user_id, name, color, icon, position) VALUES (:u, 'x', 'red', 'book', -1)",
            "shelves_position_not_negative",
        ),
        ("chats", "INSERT INTO chats (user_id, title) VALUES (:u, '')", "chats_title_length"),
        ("notes", "INSERT INTO notes (user_id, content) VALUES (:u, '')", "notes_content_length"),
        (
            "usage_events",
            "INSERT INTO usage_events (user_id, kind) VALUES (:u, 'chat'), (:u, 'wander')",
            "wander",
        ),
    ],
)
async def test_a_rule_is_held_by_the_database(
    app: Factory, seed: Seed, table: str, sql: str, rule: str
) -> None:
    ann = await seed.person()
    async with user_session(app, ann) as session:
        with pytest.raises(DBAPIError, match=rule):
            await session.execute(text(sql), {"u": ann})
    assert table


async def test_book_pages_and_sizes_must_make_sense(app: Factory, seed: Seed) -> None:
    ann = await seed.person()
    shelf = await seed.shelf(ann)
    doc = await seed.document(ann, shelf)
    cases = {
        "documents_size_positive": (
            "UPDATE documents SET size_bytes = 0 WHERE id = :d",
            {"d": doc},
        ),
        "documents_pages_positive": (
            "UPDATE documents SET page_count = 0 WHERE id = :d",
            {"d": doc},
        ),
        "highlights_rects_not_empty": (
            "INSERT INTO highlights (user_id, document_id, page, rects, color) "
            "VALUES (:u, :d, 1, CAST('[]' AS jsonb), 'yellow')",
            {"u": ann, "d": doc},
        ),
        "highlights_page_positive": (
            "INSERT INTO highlights (user_id, document_id, page, rects, color) "
            "VALUES (:u, :d, 0, CAST(:r AS jsonb), 'yellow')",
            {"u": ann, "d": doc, "r": RECTS},
        ),
        "reading_states_zoom_range": (
            "INSERT INTO reading_states (document_id, user_id, last_page, zoom, zoom_mode) "
            "VALUES (:d, :u, 1, 9, 'custom')",
            {"u": ann, "d": doc},
        ),
        "chunks_pages_valid": (
            "INSERT INTO document_chunks (user_id, document_id, chunk_index, content, page_start, "
            "page_end, embedding, embedding_model) VALUES (:u, :d, 0, 'x', 3, 2, CAST(:v AS vector), 'm')",
            {"u": ann, "d": doc, "v": vector(0)},
        ),
    }
    for rule, (sql, params) in cases.items():
        async with user_session(app, ann) as session:
            with pytest.raises(DBAPIError, match=rule):
                await session.execute(text(sql), params)


async def test_a_page_can_be_bookmarked_once(app: Factory, seed: Seed) -> None:
    ann = await seed.person()
    doc = await seed.document(ann, await seed.shelf(ann))
    sql = text("INSERT INTO bookmarks (user_id, document_id, page) VALUES (:u, :d, 4)")
    async with user_session(app, ann) as session:
        await session.execute(sql, {"u": ann, "d": doc})
    async with user_session(app, ann) as session:
        with pytest.raises(IntegrityError, match="bookmarks_document_page_key"):
            await session.execute(sql, {"u": ann, "d": doc})


async def test_a_job_cannot_be_tried_more_than_three_times(app: Factory, seed: Seed) -> None:
    ann = await seed.person()
    doc = await seed.document(ann, await seed.shelf(ann))
    async with user_session(app, ann) as session:
        with pytest.raises(DBAPIError, match="jobs_attempts_range"):
            await session.execute(
                text("INSERT INTO ingestion_jobs (document_id, attempts) VALUES (:d, 4)"),
                {"d": doc},
            )


async def test_a_message_keeps_its_citations_after_the_book_is_gone(
    app: Factory, seed: Seed
) -> None:
    ann = await seed.person()
    doc = await seed.document(ann, await seed.shelf(ann))
    chat = await seed.chat(ann)
    citations = (
        f'[{{"index": 1, "document_id": "{doc}", "page": 2, "quote": "q", "chunk_id": null}}]'
    )
    async with user_session(app, ann) as session:
        await session.execute(
            text(
                "INSERT INTO messages (chat_id, role, content, citations) "
                "VALUES (:c, 'assistant', 'answer [1]', CAST(:cit AS jsonb))"
            ),
            {"c": chat, "cit": citations},
        )
        await session.execute(text("DELETE FROM documents WHERE id = :d"), {"d": doc})
    async with user_session(app, ann) as session:
        kept = (
            await session.execute(text("SELECT citations->0->>'page' FROM messages"))
        ).scalar_one()
        assert kept == "2"


async def test_a_message_without_the_incomplete_flag_is_complete(app: Factory, seed: Seed) -> None:
    ann = await seed.person()
    chat = await seed.chat(ann)
    async with user_session(app, ann) as session:
        await session.execute(
            text("INSERT INTO messages (chat_id, role, content) VALUES (:c, 'assistant', 'hi')"),
            {"c": chat},
        )
        flag = (await session.execute(text("SELECT incomplete FROM messages"))).scalar_one()
        assert flag is False


async def test_chunk_words_are_searchable_without_any_extra_work(app: Factory, seed: Seed) -> None:
    ann = await seed.person()
    doc = await seed.document(ann, await seed.shelf(ann))
    await seed.chunk(ann, doc, 0, "Mitochondria produce energy for the cell")
    await seed.chunk(ann, doc, 1, "The treaty was signed in 1648")
    async with user_session(app, ann) as session:
        found = (
            (
                await session.execute(
                    text(
                        "SELECT content FROM document_chunks WHERE tsv @@ plainto_tsquery('english', 'energy')"
                    )
                )
            )
            .scalars()
            .all()
        )
        assert found == ["Mitochondria produce energy for the cell"]


async def test_a_vector_must_have_768_numbers(app: Factory, seed: Seed) -> None:
    ann = await seed.person()
    doc = await seed.document(ann, await seed.shelf(ann))
    async with user_session(app, ann) as session:
        with pytest.raises(DBAPIError, match="768"):
            await session.execute(
                text(
                    "INSERT INTO document_chunks (user_id, document_id, chunk_index, content, "
                    "page_start, page_end, embedding, embedding_model) "
                    "VALUES (:u, :d, 0, 'x', 1, 1, CAST('[1,2,3]' AS vector), 'm')"
                ),
                {"u": ann, "d": doc},
            )


async def test_the_nearest_chunk_comes_first_and_only_the_person_s_own_are_searched(
    app: Factory, seed: Seed
) -> None:
    ann, ben = await seed.person(), await seed.person()
    ann_doc = await seed.document(ann, await seed.shelf(ann))
    ben_doc = await seed.document(ben, await seed.shelf(ben))
    near = await seed.chunk(ann, ann_doc, 5, "close")
    await seed.chunk(ann, ann_doc, 400, "far")
    await seed.chunk(ben, ben_doc, 5, "identical, but Ben's")  # the same vector as Ann's best match
    async with user_session(app, ann) as session:
        order = (
            (
                await session.execute(
                    text(
                        "SELECT id FROM document_chunks ORDER BY embedding <=> CAST(:q AS vector) LIMIT 5"
                    ),
                    {"q": vector(5)},
                )
            )
            .scalars()
            .all()
        )
        assert order[0] == near
        assert len(order) == 2  # Ben's chunk never appears
