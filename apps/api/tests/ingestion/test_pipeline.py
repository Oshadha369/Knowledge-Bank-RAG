"""Reading a book, against a real database, with files kept in memory."""

import uuid
from collections.abc import AsyncIterator
from typing import Any

import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from kb_api.db.engine import create_engine, session_factory
from kb_api.ingestion import office, pdf
from kb_api.ingestion.errors import Transient, Unreadable
from kb_api.ingestion.pipeline import STORAGE_PROBLEM, Runtime, fail_document, process_document
from kb_api.storage import StorageUnavailable
from tests.conftest import Database, Seed, make_settings
from tests.library.conftest import FakeStore
from tests.library.fakes import FakeConverter
from tests.pdfs import make_office, make_pdf, make_scan

pytestmark = pytest.mark.anyio

MIME = {
    "pdf": "application/pdf",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "txt": "text/plain",
    "md": "text/markdown",
}


class Setup:
    def __init__(self, seed: Seed, factory: async_sessionmaker[AsyncSession], database: Database):
        self.seed, self.factory, self.database = seed, factory, database
        self.store = FakeStore()
        self.converter = FakeConverter()
        self.owner: uuid.UUID | None = None

    def runtime(self, **settings: Any) -> Runtime:
        return Runtime(
            factory=self.factory,
            store=self.store,
            converter=self.converter,
            settings=make_settings(database_url=self.database.app_url, **settings),
        )

    async def book(
        self, data: bytes, extension: str = "pdf", status: str = "processing"
    ) -> uuid.UUID:
        """A book in the state `complete` leaves it in: the file is in its final place."""
        self.owner = self.owner or await self.seed.person()
        shelf = await self.seed.shelf(self.owner)
        key = f"{self.owner}/{uuid.uuid4()}/original"
        document = await self.seed.db.fetchval(
            "INSERT INTO documents (user_id, shelf_id, name, original_filename, mime_type, "
            "size_bytes, storage_key, status) VALUES ($1, $2, 'Book', $3, $4, $5, $6, $7) "
            "RETURNING id",
            self.owner,
            shelf,
            f"book.{extension}",
            MIME[extension],
            len(data),
            key,
            status,
        )
        await self.seed.db.execute(
            "INSERT INTO ingestion_jobs (document_id, status) VALUES ($1, 'queued')", document
        )
        self.store.files[key] = data
        return uuid.UUID(str(document))

    async def run(self, document: uuid.UUID, *, last: bool = True, **settings: Any) -> None:
        assert self.owner is not None
        await process_document(self.runtime(**settings), self.owner, document, last_attempt=last)

    async def row(self, document: uuid.UUID) -> Any:
        return await self.seed.db.fetchrow("SELECT * FROM documents WHERE id = $1", document)

    async def chunks(self, document: uuid.UUID) -> list[Any]:
        return list(
            await self.seed.db.fetch(
                "SELECT chunk_index, content, page_start, page_end, embedding IS NULL AS no_vector,"
                " embedding_model FROM document_chunks WHERE document_id = $1 ORDER BY chunk_index",
                document,
            )
        )

    async def job(self, document: uuid.UUID) -> Any:
        return await self.seed.db.fetchrow(
            "SELECT status, attempts, error, started_at, finished_at FROM ingestion_jobs "
            "WHERE document_id = $1",
            document,
        )


@pytest.fixture
async def setup(database: Database, seed: Seed) -> AsyncIterator[Setup]:
    engine = create_engine(database.app_url)
    try:
        yield Setup(seed, session_factory(engine), database)
    finally:
        await engine.dispose()


# A PDF is shown as it is


async def test_a_pdf_is_read_page_by_page(setup: Setup) -> None:
    data = make_pdf(["Alpha page text.", "Beta page text.", "Gamma page text."])
    book = await setup.book(data)
    await setup.run(book)
    row = await setup.row(book)
    assert (row["status"], row["page_count"], row["error_message"]) == ("ready", 3, None)
    assert row["pdf_storage_key"] == row["storage_key"]  # shown as it is: no copy
    chunks = await setup.chunks(book)
    assert [(c["chunk_index"], c["page_start"], c["page_end"]) for c in chunks] == [
        (0, 1, 1),
        (1, 2, 2),
        (2, 3, 3),
    ]
    assert [c["content"] for c in chunks] == [
        "Alpha page text.",
        "Beta page text.",
        "Gamma page text.",
    ]
    assert all(c["no_vector"] and c["embedding_model"] is None for c in chunks)  # BE-6 fills these
    job = await setup.job(book)
    assert (job["status"], job["attempts"], job["error"]) == ("succeeded", 1, None)
    assert job["finished_at"] is not None and setup.converter.calls == []


async def test_a_long_page_becomes_several_passages_on_the_same_page(setup: Setup) -> None:
    long_text = "\n".join(
        f"Sentence {i:02d} " + "of a long page with many small words " * 2 for i in range(50)
    )
    book = await setup.book(make_pdf(["Short first page.", long_text, "Last page."]))
    await setup.run(book)
    chunks = await setup.chunks(book)
    pages = [c["page_start"] for c in chunks]
    assert pages == sorted(pages) and set(pages) == {1, 2, 3}
    assert pages.count(2) >= 2
    assert [c["chunk_index"] for c in chunks] == list(range(len(chunks)))
    assert all(c["page_start"] == c["page_end"] for c in chunks)


async def test_reading_again_replaces_the_passages_instead_of_doubling_them(setup: Setup) -> None:
    book = await setup.book(make_pdf(["One page of text here."]))
    await setup.run(book)
    await setup.seed.db.execute("UPDATE documents SET status = 'processing' WHERE id = $1", book)
    await setup.run(book)
    assert len(await setup.chunks(book)) == 1


@pytest.mark.parametrize("status", ["ready", "failed"])
async def test_a_book_that_is_not_being_processed_is_left_alone(setup: Setup, status: str) -> None:
    book = await setup.book(make_pdf(["Some text on a page."]), status=status)
    await setup.run(book)
    assert await setup.chunks(book) == []
    assert (await setup.row(book))["status"] == status


async def test_a_book_deleted_before_reading_is_skipped(setup: Setup) -> None:
    book = await setup.book(make_pdf(["Some text on a page."]))
    await setup.seed.db.execute("DELETE FROM documents WHERE id = $1", book)
    await setup.run(book)  # nothing to do, and no error


# Books that cannot be read

BAD = {
    "scan": (make_scan(4), "pdf", pdf.SCAN),
    "damaged": (b"%PDF-1.7\nthis is garbage", "pdf", pdf.DAMAGED),
    "html": (b"<html><script>alert(1)</script></html>", "pdf", pdf.DAMAGED),
}


@pytest.mark.parametrize("name", list(BAD))
async def test_an_unreadable_book_fails_with_a_plain_reason_and_keeps_the_original(
    setup: Setup, name: str
) -> None:
    data, extension, message = BAD[name]
    book = await setup.book(data, extension)
    await setup.run(book)
    row = await setup.row(book)
    assert (row["status"], row["error_message"]) == ("failed", message)
    assert row["pdf_storage_key"] is None and row["page_count"] is None
    assert setup.store.files[row["storage_key"]] == data  # the original is kept
    assert await setup.chunks(book) == []
    job = await setup.job(book)
    assert job["status"] == "failed" and job["error"] == "unreadable"


async def test_a_book_with_too_many_pages_fails(setup: Setup) -> None:
    book = await setup.book(make_pdf(["Page with some text."] * 6))
    await setup.run(book, max_pages=5)
    row = await setup.row(book)
    assert row["status"] == "failed" and "more pages" in row["error_message"]


async def test_a_book_with_too_much_text_fails(setup: Setup) -> None:
    book = await setup.book(make_pdf(["\n".join(["word word word word"] * 40)] * 4))
    await setup.run(book, max_text_chars=1_000)
    assert (await setup.row(book))["status"] == "failed"


# Other formats go through the converter


@pytest.mark.parametrize("extension", ["docx", "xlsx", "pptx"])
async def test_an_office_file_is_converted_and_the_pdf_is_kept(
    setup: Setup, extension: str
) -> None:
    book = await setup.book(make_office(extension), extension)
    await setup.run(book)
    row = await setup.row(book)
    assert (row["status"], row["page_count"]) == ("ready", 2)
    assert row["pdf_storage_key"] == row["storage_key"].removesuffix("/original") + "/view.pdf"
    assert setup.store.files[row["pdf_storage_key"]].startswith(b"%PDF-")
    assert row["storage_key"] in setup.store.files  # the original stays too
    assert setup.converter.calls == [extension]
    assert [c["page_start"] for c in await setup.chunks(book)] == [1, 2]


@pytest.mark.parametrize("extension", ["txt", "md"])
async def test_a_text_file_is_converted_too(setup: Setup, extension: str) -> None:
    book = await setup.book(b"Some plain notes about cells.\nSecond line.", extension)
    await setup.run(book)
    row = await setup.row(book)
    assert row["status"] == "ready" and row["pdf_storage_key"].endswith("/view.pdf")
    assert "plain notes" in (await setup.chunks(book))[0]["content"]


async def test_a_zip_bomb_is_refused_before_the_converter_sees_it(
    setup: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(office, "MAX_UNPACKED_BYTES", 1_000_000)
    book = await setup.book(make_office("docx", {"word/media/x.bin": b"\x00" * 5_000_000}), "docx")
    await setup.run(book)
    row = await setup.row(book)
    assert (row["status"], row["error_message"]) == ("failed", office.TOO_COMPLEX)
    assert setup.converter.calls == []


async def test_a_word_file_that_is_really_something_else_is_refused(setup: Setup) -> None:
    book = await setup.book(make_office("xlsx"), "docx")
    await setup.run(book)
    row = await setup.row(book)
    assert row["status"] == "failed" and "doesn't look like a Word" in row["error_message"]
    assert setup.converter.calls == []


async def test_when_the_converter_gives_up_the_book_fails_with_its_message(setup: Setup) -> None:
    setup.converter.problem = Unreadable(
        "Opening this file took too long. Your original file is kept."
    )
    book = await setup.book(make_office("pptx"), "pptx")
    await setup.run(book)
    row = await setup.row(book)
    assert (row["status"], row["error_message"]) == ("failed", setup.converter.problem.message)
    assert not any(key.endswith("view.pdf") for key in setup.store.files)


async def test_a_converted_file_with_no_text_fails_and_leaves_no_pdf_behind(setup: Setup) -> None:
    class Blank(FakeConverter):
        async def to_pdf(self, data: bytes, extension: str) -> bytes:
            return make_scan(2)

    setup.converter = Blank()
    book = await setup.book(make_office("docx"), "docx")
    await setup.run(book)
    row = await setup.row(book)
    assert row["status"] == "failed" and "couldn't find any text" in row["error_message"]
    assert not any(key.endswith("view.pdf") for key in setup.store.files)


async def test_a_book_deleted_while_it_is_being_read_leaves_no_files_or_passages(
    setup: Setup,
) -> None:
    book = await setup.book(make_office("docx"), "docx")

    class DeletesTheBook(FakeConverter):
        async def to_pdf(self, data: bytes, extension: str) -> bytes:
            await setup.seed.db.execute("DELETE FROM documents WHERE id = $1", book)
            return await super().to_pdf(data, extension)

    setup.converter = DeletesTheBook()
    await setup.run(book)
    assert not any(key.endswith("view.pdf") for key in setup.store.files)
    assert await setup.chunks(book) == []


# Problems outside the book


async def test_a_storage_problem_is_retried_and_ends_the_book_only_on_the_last_try(
    setup: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    book = await setup.book(make_pdf(["Some text on a page."]))

    async def broken(key: str, *, max_bytes: int) -> bytes:
        raise StorageUnavailable("endpoint-and-keys-must-not-leak")

    monkeypatch.setattr(setup.store, "download", broken)
    with pytest.raises(Transient):
        await setup.run(book, last=False)
    row = await setup.row(book)
    assert row["status"] == "processing" and row["error_message"] is None
    assert (await setup.job(book))["status"] == "running"

    await setup.run(book, last=True)
    row = await setup.row(book)
    assert (row["status"], row["error_message"]) == ("failed", STORAGE_PROBLEM)
    assert "leak" not in row["error_message"]
    assert (await setup.job(book))["error"] == "StorageUnavailable"


async def test_a_retry_after_a_storage_problem_reads_the_book(
    setup: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    book = await setup.book(make_pdf(["Some text on a page."]))
    real = setup.store.download
    calls = {"n": 0}

    async def once_broken(key: str, *, max_bytes: int) -> bytes:
        calls["n"] += 1
        if calls["n"] == 1:
            raise StorageUnavailable("down")
        return await real(key, max_bytes=max_bytes)

    monkeypatch.setattr(setup.store, "download", once_broken)
    with pytest.raises(Transient):
        await setup.run(book, last=False)
    await setup.run(book, last=False)
    assert (await setup.row(book))["status"] == "ready"
    assert (await setup.job(book))["attempts"] == 2


async def test_a_book_can_be_ended_from_outside_once(setup: Setup) -> None:
    book = await setup.book(make_pdf(["Some text on a page."]))
    await fail_document(setup.runtime(), setup.owner, book, "Too slow.", internal="Timeout")  # type: ignore[arg-type]
    await fail_document(setup.runtime(), setup.owner, book, "Second.", internal="Other")  # type: ignore[arg-type]
    row = await setup.row(book)
    assert (row["status"], row["error_message"]) == ("failed", "Too slow.")
    assert (await setup.job(book))["error"] == "Timeout"


async def test_other_people_cannot_have_their_books_read_by_a_job_for_someone_else(
    setup: Setup,
) -> None:
    book = await setup.book(make_pdf(["Some text on a page."]))
    stranger = await setup.seed.person()
    await process_document(setup.runtime(), stranger, book, last_attempt=True)
    assert (await setup.row(book))["status"] == "processing"  # not theirs: row-level security
    assert await setup.chunks(book) == []
