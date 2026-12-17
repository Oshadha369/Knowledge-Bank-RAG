"""What the worker runs. Kept small: the work itself is in `pipeline.py`."""

import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from types import TracebackType
from typing import Any
from uuid import UUID

from rq import get_current_job
from rq.job import Job

from kb_api.config import get_settings
from kb_api.db.engine import create_engine, session_factory
from kb_api.ingestion.convert import LibreOfficeConverter
from kb_api.ingestion.pipeline import TOOK_TOO_LONG, Runtime, fail_document, process_document
from kb_api.storage import S3Store

log = logging.getLogger("kb_api.ingestion")


@asynccontextmanager
async def build_runtime() -> AsyncIterator[Runtime]:
    """The database, the file store and the converter, made from the settings, for one job."""
    settings = get_settings()
    engine = create_engine(settings.database_url.get_secret_value())
    try:
        yield Runtime(
            factory=session_factory(engine),
            store=S3Store(
                bucket=settings.storage_bucket,
                access_key_id=settings.storage_access_key_id.get_secret_value(),
                secret_access_key=settings.storage_secret_access_key.get_secret_value(),
                region=settings.storage_region,
                endpoint=settings.storage_endpoint,
                public_endpoint=settings.storage_public_endpoint,
            ),
            converter=LibreOfficeConverter(settings.soffice_path, settings.convert_timeout_seconds),
            settings=settings,
        )
    finally:
        await engine.dispose()


def run_job(user_id: str, document_id: str) -> None:
    job = get_current_job()
    # `retries_left` counts the tries still to come; none left means this is the last one.
    last_attempt = not (job is not None and job.retries_left)
    asyncio.run(_run(UUID(user_id), UUID(document_id), last_attempt))


async def _run(user_id: UUID, document_id: UUID, last_attempt: bool) -> None:
    async with build_runtime() as runtime:
        await process_document(runtime, user_id, document_id, last_attempt=last_attempt)


def on_failed(
    job: Job,
    connection: Any,
    exc_type: type[BaseException] | None,
    exc_value: BaseException | None,
    traceback: TracebackType | None,
) -> None:
    """The worker could not finish the job (it ran out of time or memory, or crashed). Runs after
    every failed try; only the last one ends the book."""
    if job.should_retry:
        return
    user_id, document_id = job.args
    log.error("a book could not be read", extra={"document_id": document_id})

    async def end() -> None:
        async with build_runtime() as runtime:
            await fail_document(
                runtime,
                UUID(user_id),
                UUID(document_id),
                TOOK_TOO_LONG,
                internal=exc_type.__name__ if exc_type else "failed",
            )

    asyncio.run(end())
