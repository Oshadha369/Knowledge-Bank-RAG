"""Step two of reading a book: give every saved passage its vector (BE-6).

Resumable: it only works on passages that have no vector (or one from another model), a batch at
a time, and saves each batch before asking for the next. A retry after a failure carries on where
the last try stopped, and the same code serves "embed this book again with a newer model".
"""

import logging
import time
from uuid import UUID

from sqlalchemy import or_, select, update

from kb_api.db.engine import user_session
from kb_api.db.models import DocumentChunk
from kb_api.embeddings import embed_texts
from kb_api.embeddings.prompts import as_document
from kb_api.ingestion.runtime import Runtime

log = logging.getLogger("kb_api.ingestion")


JOB_MARGIN = 30  # seconds kept free at the end of the job, to finish and report


def job_deadline(runtime: Runtime, started: float | None = None) -> float:
    """When embedding must stop: before the job's own time limit, which would blame the book."""
    return (started if started is not None else time.monotonic()) + max(
        0, runtime.settings.job_timeout_seconds - JOB_MARGIN
    )


async def embed_pending(
    runtime: Runtime,
    user_id: UUID,
    document_id: UUID,
    title: str,
    *,
    deadline: float | None = None,
) -> int:
    """Gives vectors to every passage of the book that lacks one from the current model. Returns
    how many it did. Raises ProviderBusy (worth another try later, also when time ran out: what
    is done is saved) or ProviderRejected (final)."""
    model = runtime.embedder.model
    deadline = job_deadline(runtime) if deadline is None else deadline
    settings = runtime.settings
    stale = or_(
        DocumentChunk.embedding.is_(None), DocumentChunk.embedding_model.is_distinct_from(model)
    )
    done: set[UUID] = set()
    while True:
        async with user_session(runtime.factory, user_id) as db:
            rows = (
                await db.execute(
                    select(DocumentChunk.id, DocumentChunk.content)
                    .where(DocumentChunk.document_id == document_id, stale)
                    .order_by(DocumentChunk.chunk_index)
                    .limit(settings.embedding_batch_size)
                )
            ).all()
        if not rows:
            return len(done)
        if any(row.id in done for row in rows):
            # A vector was "saved" but the passage still looks unembedded: stop, never loop.
            raise RuntimeError("embedding made no progress")
        vectors = await embed_texts(
            runtime.embedder,
            [as_document(row.content, title) for row in rows],
            retries=settings.embedding_retries,
            deadline=deadline,
        )
        async with user_session(runtime.factory, user_id) as db:
            await db.execute(
                update(DocumentChunk),
                [
                    {"id": row.id, "embedding": vector, "embedding_model": model}
                    for row, vector in zip(rows, vectors, strict=True)
                ],
            )
        done.update(row.id for row in rows)
