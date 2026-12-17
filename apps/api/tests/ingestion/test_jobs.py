"""The queue: a book is handed to a real worker through Valkey and comes out read."""

from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager
from types import SimpleNamespace
from typing import Any

import anyio
import pytest
from redis import Redis
from rq import Queue, SimpleWorker
from rq.timeouts import TimerDeathPenalty

from kb_api.db.engine import create_engine, session_factory
from kb_api.ingestion import jobs
from kb_api.ingestion.pipeline import TOOK_TOO_LONG, Runtime
from kb_api.ingestion.queueing import QUEUE, UNAVAILABLE, RqIngestor, queue_connection
from tests.conftest import VALKEY_URL, Database, Seed, make_settings
from tests.ingestion.test_pipeline import Setup
from tests.pdfs import make_pdf

pytestmark = pytest.mark.anyio


@pytest.fixture
def connection() -> Iterator[Redis]:
    redis = queue_connection(VALKEY_URL)
    Queue(QUEUE, connection=redis).empty()
    yield redis
    Queue(QUEUE, connection=redis).empty()
    redis.close()


@pytest.fixture
async def setup(database: Database, seed: Seed) -> AsyncIterator[Setup]:
    engine = create_engine(database.app_url)
    try:
        yield Setup(seed, session_factory(engine), database)
    finally:
        await engine.dispose()


def use_runtime(monkeypatch: pytest.MonkeyPatch, setup: Setup) -> None:
    """The worker builds its own database connection in its own thread; give it the test one."""

    @asynccontextmanager
    async def build() -> AsyncIterator[Runtime]:
        engine = create_engine(setup.database.app_url)
        try:
            yield Runtime(
                factory=session_factory(engine),
                store=setup.store,
                converter=setup.converter,
                settings=make_settings(database_url=setup.database.app_url),
            )
        finally:
            await engine.dispose()

    monkeypatch.setattr(jobs, "build_runtime", build)


class ThreadWorker(SimpleWorker):
    """Runs jobs in this process, from a thread. Signals only work in the main thread, so the job
    time limit uses a timer (RQ's default on Linux is a signal)."""

    death_penalty_class = TimerDeathPenalty

    def _install_signal_handlers(self) -> None:
        return


async def work(connection: Redis) -> None:
    def run() -> None:
        ThreadWorker([Queue(QUEUE, connection=connection)], connection=connection).work(burst=True)

    await anyio.to_thread.run_sync(run)


async def test_a_queued_book_is_read_by_the_worker(
    setup: Setup, connection: Redis, monkeypatch: pytest.MonkeyPatch
) -> None:
    use_runtime(monkeypatch, setup)
    book = await setup.book(make_pdf(["Cells are small.", "Cells divide."]))
    assert setup.owner is not None
    await RqIngestor(connection, make_settings(), setup.runtime()).start(setup.owner, book)
    assert len(Queue(QUEUE, connection=connection)) == 1

    await work(connection)

    row = await setup.row(book)
    assert (row["status"], row["page_count"]) == ("ready", 2)
    assert [c["page_start"] for c in await setup.chunks(book)] == [1, 2]
    assert len(Queue(QUEUE, connection=connection)) == 0


async def test_a_book_the_worker_cannot_read_ends_as_failed_with_its_reason(
    setup: Setup, connection: Redis, monkeypatch: pytest.MonkeyPatch
) -> None:
    use_runtime(monkeypatch, setup)
    book = await setup.book(b"%PDF-1.7 not really")
    assert setup.owner is not None
    await RqIngestor(connection, make_settings(), setup.runtime()).start(setup.owner, book)
    await work(connection)
    row = await setup.row(book)
    assert row["status"] == "failed" and row["error_message"]
    assert len(Queue(QUEUE, connection=connection)) == 0  # not retried: a bad book stays bad


async def test_the_job_is_queued_with_retries_and_a_time_limit(
    setup: Setup, connection: Redis
) -> None:
    book = await setup.book(make_pdf(["Some text on a page."]))
    assert setup.owner is not None
    settings = make_settings(job_timeout_seconds=77, convert_timeout_seconds=30)
    await RqIngestor(connection, settings, setup.runtime()).start(setup.owner, book)
    (job,) = Queue(QUEUE, connection=connection).jobs
    assert job.func_name == jobs.run_job.__module__ + ".run_job"
    assert list(job.args) == [str(setup.owner), str(book)]
    assert job.timeout == 77
    assert job.retries_left == 2 and job.retry_intervals == [15, 60]
    assert job.failure_callback is jobs.on_failed


async def test_when_the_queue_is_down_the_book_fails_instead_of_waiting_forever(
    setup: Setup,
) -> None:
    book = await setup.book(make_pdf(["Some text on a page."]))
    assert setup.owner is not None
    down = queue_connection("valkey://127.0.0.1:1/0", socket_connect_timeout=0.2)
    await RqIngestor(down, make_settings(), setup.runtime()).start(setup.owner, book)
    row = await setup.row(book)
    assert (row["status"], row["error_message"]) == ("failed", UNAVAILABLE)
    assert (await setup.job(book))["error"] == "queue_down"


@pytest.mark.parametrize(("should_retry", "ends"), [(True, False), (False, True)])
async def test_a_crashed_job_ends_the_book_only_when_no_retry_is_left(
    setup: Setup, monkeypatch: pytest.MonkeyPatch, should_retry: bool, ends: bool
) -> None:
    use_runtime(monkeypatch, setup)
    book = await setup.book(make_pdf(["Some text on a page."]))
    job: Any = SimpleNamespace(should_retry=should_retry, args=[str(setup.owner), str(book)])

    await anyio.to_thread.run_sync(jobs.on_failed, job, None, TimeoutError, TimeoutError(), None)

    row = await setup.row(book)
    if ends:
        assert (row["status"], row["error_message"]) == ("failed", TOOK_TOO_LONG)
    else:
        assert row["status"] == "processing"


def test_the_address_is_translated_for_the_queue_library() -> None:
    plain = queue_connection("valkey://host:6379/3").connection_pool
    assert plain.connection_kwargs["host"] == "host" and plain.connection_kwargs["db"] == 3
    secure = queue_connection("valkeys://host:6380/0").connection_pool
    assert secure.connection_class.__name__ == "SSLConnection"
