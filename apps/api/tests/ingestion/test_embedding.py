"""Giving passages their vectors: the book is ready only once it can be searched, a failure halfway
keeps what is done, and a retry carries on from there."""

import time

import pytest

from kb_api.embeddings import ProviderBusy, ProviderRejected
from kb_api.embeddings.errors import LimitInfo
from kb_api.embeddings.fake import FakeEmbedder
from kb_api.ingestion.embedding import embed_pending
from kb_api.ingestion.errors import Transient
from kb_api.ingestion.pipeline import EMBED_BUSY, EMBED_DAILY_LIMIT, EMBED_FAILED
from kb_api.ingestion.reembed import reembed_document, stale_books
from tests.conftest import Database
from tests.ingestion.support import Setup
from tests.pdfs import make_pdf

pytestmark = pytest.mark.anyio

FIVE_PAGES = make_pdf([f"Page {n} talks about topic number {n}." for n in range(1, 6)])


class Scripted(FakeEmbedder):
    """The fake model, except that chosen calls fail first."""

    model = "fake-hash-768"

    def __init__(self, *failures: Exception | None) -> None:
        self.failures = list(failures)
        self.seen: list[list[str]] = []

    async def embed(self, texts: list[str]) -> list[list[float]]:
        self.seen.append(texts)
        if self.failures:
            failure = self.failures.pop(0)
            if failure is not None:
                raise failure
        return await super().embed(texts)


class Newer(FakeEmbedder):
    model = "fake-hash-768-v2"


async def vectors(setup: Setup, book: object) -> list[tuple[bool, str | None]]:
    rows = await setup.seed.db.fetch(
        "SELECT embedding IS NOT NULL AS has, embedding_model AS model FROM document_chunks "
        "WHERE document_id = $1 ORDER BY chunk_index",
        book,
    )
    return [(r["has"], r["model"]) for r in rows]


async def test_passages_are_sent_with_the_book_title_the_way_the_model_expects(
    setup: Setup,
) -> None:
    setup.embedder = Scripted()
    book = await setup.book(make_pdf(["Cells divide by mitosis."]))
    await setup.run(book)
    assert setup.embedder.seen == [["title: Book | text: Cells divide by mitosis."]]


async def test_a_book_is_not_ready_while_its_model_is_busy_but_keeps_its_passages(
    setup: Setup,
) -> None:
    setup.embedder = Scripted(*[ProviderBusy("x")] * 10)
    book = await setup.book(FIVE_PAGES)
    with pytest.raises(Transient):
        await setup.run(book, last=False, embedding_retries=0)
    row = await setup.row(book)
    assert row["status"] == "processing" and row["page_count"] == 5
    assert len(await setup.chunks(book)) == 5  # saved, so the next try does not read again
    assert (await setup.job(book))["status"] == "running"


async def test_the_last_try_ends_the_book_with_a_plain_reason_and_keeps_everything(
    setup: Setup,
) -> None:
    setup.embedder = Scripted(*[ProviderBusy("x")] * 10)
    book = await setup.book(FIVE_PAGES)
    await setup.run(book, last=True, embedding_retries=0)
    row = await setup.row(book)
    assert (row["status"], row["error_message"]) == ("failed", EMBED_BUSY)
    assert len(await setup.chunks(book)) == 5
    assert setup.store.files[row["storage_key"]] == FIVE_PAGES  # the original
    assert (await setup.job(book))["error"] == "ProviderBusy"


async def test_a_retry_carries_on_with_the_passages_still_missing_a_vector(
    setup: Setup,
) -> None:
    # Batches of two: the first batch works, the second finds the model busy.
    setup.embedder = Scripted(None, ProviderBusy("x"))
    book = await setup.book(FIVE_PAGES)
    downloads = []
    real = setup.store.download

    async def counting(key: str, *, max_bytes: int) -> bytes:
        downloads.append(key)
        return await real(key, max_bytes=max_bytes)

    setup.store.download = counting  # type: ignore[method-assign]
    with pytest.raises(Transient):
        await setup.run(book, last=False, embedding_batch_size=2, embedding_retries=0)
    assert [has for has, _ in await vectors(setup, book)] == [True, True, False, False, False]

    await setup.run(book, last=False, embedding_batch_size=2, embedding_retries=0)

    assert [has for has, _ in await vectors(setup, book)] == [True] * 5
    assert (await setup.row(book))["status"] == "ready"
    assert len(downloads) == 1  # the file was read once, not again
    # The second try asked only for the three that were missing (batches of 2 then 1).
    assert [len(batch) for batch in setup.embedder.seen] == [2, 2, 2, 1]
    assert (await setup.job(book))["attempts"] == 2


async def test_pressing_try_again_after_a_failure_finishes_the_book(
    setup: Setup,
) -> None:
    setup.embedder = Scripted(*[ProviderBusy("x")] * 10)
    book = await setup.book(FIVE_PAGES)
    await setup.run(book, last=True, embedding_retries=0)
    assert (await setup.row(book))["status"] == "failed"
    await setup.seed.db.execute(
        "UPDATE documents SET status = 'processing', error_message = NULL WHERE id = $1", book
    )
    setup.embedder = FakeEmbedder()
    await setup.run(book)
    assert (await setup.row(book))["status"] == "ready"
    assert len(await setup.chunks(book)) == 5  # not doubled


async def test_a_model_that_refuses_ends_the_book_without_more_tries(
    setup: Setup,
) -> None:
    setup.embedder = Scripted(ProviderRejected("no"))
    book = await setup.book(FIVE_PAGES)
    await setup.run(book, last=False)  # not the last try, yet nothing is raised
    row = await setup.row(book)
    assert (row["status"], row["error_message"]) == ("failed", EMBED_FAILED)
    assert (await setup.job(book))["error"] == "embedding_rejected"


async def test_a_book_deleted_while_it_was_embedded_is_left_alone(
    setup: Setup,
) -> None:
    book = await setup.book(FIVE_PAGES)

    class Deleting(FakeEmbedder):
        async def embed(self, texts: list[str]) -> list[list[float]]:
            await setup.seed.db.execute("DELETE FROM documents WHERE id = $1", book)
            return await super().embed(texts)

    setup.embedder = Deleting()
    await setup.run(book)
    assert await setup.chunks(book) == []


# Embedding again with a newer model


async def test_a_ready_book_gets_new_vectors_and_stays_ready_and_searchable(
    setup: Setup,
) -> None:
    book = await setup.book(FIVE_PAGES)
    await setup.run(book)
    assert {m for _, m in await vectors(setup, book)} == {"fake-hash-768"}

    setup.embedder = Newer()
    assert await reembed_document(setup.runtime(), setup.owner, book) == 5  # type: ignore[arg-type]

    assert {m for _, m in await vectors(setup, book)} == {"fake-hash-768-v2"}
    assert (await setup.row(book))["status"] == "ready"
    assert await reembed_document(setup.runtime(), setup.owner, book) == 0  # nothing left to do  # type: ignore[arg-type]


async def test_old_vectors_stay_until_their_new_ones_are_saved(
    setup: Setup,
) -> None:
    book = await setup.book(FIVE_PAGES)
    await setup.run(book)
    setup.embedder = type("Half", (Scripted, Newer), {})(None, ProviderBusy("x"))  # type: ignore[arg-type]
    setup.embedder.model = "fake-hash-768-v2"
    with pytest.raises(ProviderBusy):
        await reembed_document(
            setup.runtime(embedding_batch_size=2, embedding_retries=0),
            setup.owner,  # type: ignore[arg-type]
            book,
        )
    after = await vectors(setup, book)
    assert [m for _, m in after] == ["fake-hash-768-v2"] * 2 + ["fake-hash-768"] * 3
    assert all(has for has, _ in after)  # no passage lost its vector, so search keeps working


async def test_only_finished_books_are_embedded_again(setup: Setup) -> None:
    book = await setup.book(FIVE_PAGES, status="failed")
    assert await reembed_document(setup.runtime(), setup.owner, book) == 0  # type: ignore[arg-type]


async def test_a_stranger_cannot_embed_someone_elses_book(setup: Setup) -> None:
    book = await setup.book(FIVE_PAGES)
    await setup.run(book)
    setup.embedder = Newer()
    stranger = await setup.seed.person()
    assert await reembed_document(setup.runtime(), stranger, book) == 0
    assert {m for _, m in await vectors(setup, book)} == {"fake-hash-768"}


async def test_the_list_of_books_to_embed_again_holds_only_stale_ones(
    setup: Setup,
    database: Database,
) -> None:
    old = await setup.book(FIVE_PAGES)
    await setup.run(old)
    assert await stale_books(database.owner_url, "fake-hash-768", 100) == []
    found = await stale_books(database.owner_url, "fake-hash-768-v2", 100)
    assert found == [(setup.owner, old)]
    assert await stale_books(database.owner_url, "fake-hash-768-v2", 0) == []


async def test_embed_pending_on_an_empty_book_does_nothing(setup: Setup) -> None:
    book = await setup.book(FIVE_PAGES, status="failed")
    assert await embed_pending(setup.runtime(), setup.owner, book, "Book") == 0  # type: ignore[arg-type]


async def test_a_fifty_page_book_is_searchable_well_within_two_minutes(setup: Setup) -> None:
    # NFR-002. This times our own work (reading, saving, batching) with the stand-in model; the
    # real model's speed is not measured here (no key), see DESIGN.md D-57.
    pages = [
        f"Chapter {n} explains subject{n} with several sentences of body text." * 4
        for n in range(50)
    ]
    book = await setup.book(make_pdf(pages))
    started = time.monotonic()
    await setup.run(book)
    assert time.monotonic() - started < 120
    assert (await setup.row(book))["status"] == "ready"

    # Searchable: the nearest passage to a question about page 38 is on page 38.
    (question,) = await FakeEmbedder().embed(["what does chapter 37 say about subject37"])
    nearest = await setup.seed.db.fetchrow(
        "SELECT page_start FROM document_chunks WHERE document_id = $1 "
        "ORDER BY embedding <=> $2::vector LIMIT 1",
        book,
        "[" + ",".join(map(str, question)) + "]",
    )
    assert nearest["page_start"] == 38


async def test_embedding_stops_before_the_job_time_limit_so_the_book_is_not_blamed(
    setup: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("kb_api.ingestion.embedding.JOB_MARGIN", 10_000)  # no time is left
    setup.embedder = Scripted()
    book = await setup.book(FIVE_PAGES)
    with pytest.raises(Transient):
        await setup.run(book, last=False)
    assert setup.embedder.seen == []  # no call was made
    assert len(await setup.chunks(book)) == 5 and (await setup.row(book))["status"] == "processing"
    await setup.run(book, last=True)
    row = await setup.row(book)
    assert (row["status"], row["error_message"]) == ("failed", EMBED_BUSY)  # not "too big"


async def test_a_used_up_day_ends_the_book_at_once_instead_of_retrying_into_a_wall(
    setup: Setup,
) -> None:
    done = ProviderBusy("x", None, LimitInfo("day", 1000, 19096.0))
    setup.embedder = Scripted(*[done] * 10)
    book = await setup.book(FIVE_PAGES)
    await setup.run(book, last=False, embedding_retries=0)  # not the last try, and no Transient
    row = await setup.row(book)
    assert (row["status"], row["error_message"]) == ("failed", EMBED_DAILY_LIMIT)
    assert len(await setup.chunks(book)) == 5  # the passages are kept, so "Try again" carries on
    assert setup.store.files[row["storage_key"]] == FIVE_PAGES
    assert (await setup.job(book))["error"] == "daily_limit"
