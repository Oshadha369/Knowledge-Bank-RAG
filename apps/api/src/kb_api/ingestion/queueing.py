"""Handing a book to the worker. `RqIngestor` puts a job on the queue (RQ on Valkey); the worker
process picks it up. `InlineIngestor` reads the book right here, for tests only."""

import asyncio
import logging
from typing import Protocol
from uuid import UUID

from redis import Redis
from rq import Callback, Queue, Retry

from kb_api.config import Settings
from kb_api.ingestion.pipeline import fail_document, process_document
from kb_api.ingestion.runtime import Runtime

log = logging.getLogger("kb_api.ingestion")

QUEUE = "ingestion"
JOB = "kb_api.ingestion.jobs.run_job"
ON_FAILED = "kb_api.ingestion.jobs.on_failed"
UNAVAILABLE = "We couldn't start reading this book just now. Please press 'Try again' in a moment."


def queue_connection(url: str, **options: float) -> Redis:
    """RQ talks through redis-py, which knows only redis:// addresses; Valkey speaks the same."""
    for ours, theirs in (("valkeys://", "rediss://"), ("valkey://", "redis://")):
        if url.startswith(ours):
            url = theirs + url.removeprefix(ours)
    return Redis.from_url(url, **options)


class Ingestor(Protocol):
    async def start(self, user_id: UUID, document_id: UUID) -> None:
        """Called after the book was saved as `processing`. Never raises."""


class RqIngestor:
    def __init__(self, connection: Redis, settings: Settings, runtime: Runtime) -> None:
        self._queue = Queue(QUEUE, connection=connection)
        self._settings = settings
        self._runtime = runtime  # only used to end a book when it could not even be queued

    async def start(self, user_id: UUID, document_id: UUID) -> None:
        try:
            await asyncio.to_thread(self._enqueue, user_id, document_id)
        except Exception:
            # Valkey is down, say. The book must not stay "processing" forever.
            log.exception("could not queue a book", extra={"document_id": str(document_id)})
            try:
                await fail_document(
                    self._runtime, user_id, document_id, UNAVAILABLE, internal="queue_down"
                )
            except Exception:
                log.exception("could not mark a book as failed")

    def _enqueue(self, user_id: UUID, document_id: UUID) -> None:
        self._queue.enqueue(
            JOB,
            str(user_id),
            str(document_id),
            job_timeout=self._settings.job_timeout_seconds,
            # Only a problem outside the book is retried; a book that cannot be read is final.
            retry=Retry(max=2, interval=[15, 60]),
            on_failure=Callback(ON_FAILED),
            failure_ttl=86_400,
            result_ttl=0,
        )


class InlineIngestor:
    """Reads the book now, in this process. For tests; production uses the worker."""

    def __init__(self, runtime: Runtime) -> None:
        self._runtime = runtime

    async def start(self, user_id: UUID, document_id: UUID) -> None:
        try:
            await process_document(self._runtime, user_id, document_id, last_attempt=True)
        except Exception:
            log.exception("reading a book failed", extra={"document_id": str(document_id)})
