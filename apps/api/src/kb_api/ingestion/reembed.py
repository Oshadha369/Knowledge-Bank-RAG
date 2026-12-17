"""Embedding books again after the model changed (DESIGN.md D-57).

`python -m kb_api.ingestion.reembed` lists the books that have passages from another model (or
none) and queues one job for each; the worker does the rest, a book at a time. Passages keep
their old vectors until their new ones are saved, so search never loses a book meanwhile.

Listing needs to see every person's books, which row-level security forbids the app's role: it
signs in as the table owner (`KB_MIGRATION_DATABASE_URL`), which must be allowed to bypass
row-level security (Supabase's `postgres` role is). It reads ids only, never text.
"""

import argparse
import asyncio
import logging
from uuid import UUID

from rq import Queue, Retry
from sqlalchemy import select

from kb_api.config import get_settings
from kb_api.db.engine import create_engine, user_session
from kb_api.db.models import Document, DocumentChunk
from kb_api.embeddings import make_provider
from kb_api.ingestion.embedding import embed_pending
from kb_api.ingestion.queueing import QUEUE, queue_connection
from kb_api.ingestion.runtime import Runtime
from kb_api.logging_setup import configure_logging

REEMBED_JOB = "kb_api.ingestion.jobs.reembed_job"


async def reembed_document(runtime: Runtime, user_id: UUID, document_id: UUID) -> int:
    """Re-embeds the stale passages of one finished book. Returns how many it did."""
    async with user_session(runtime.factory, user_id) as db:
        title = (
            await db.execute(
                select(Document.name).where(Document.id == document_id, Document.status == "ready")
            )
        ).scalar_one_or_none()
    if title is None:
        return 0  # deleted, or not a finished book
    return await embed_pending(runtime, user_id, document_id, title)


async def stale_books(owner_url: str, model: str, limit: int) -> list[tuple[UUID, UUID]]:
    engine = create_engine(owner_url)
    try:
        async with engine.connect() as connection:
            rows = await connection.execute(
                select(DocumentChunk.user_id, DocumentChunk.document_id)
                .where(
                    DocumentChunk.embedding.is_not(None),
                    DocumentChunk.embedding_model.is_distinct_from(model),
                )
                .distinct()
                .limit(limit)
            )
            return [(row.user_id, row.document_id) for row in rows]
    finally:
        await engine.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(description="Queue books for embedding with the current model")
    parser.add_argument(
        "--limit", type=int, default=1000, help="most books to queue (default 1000)"
    )
    parser.add_argument("--dry-run", action="store_true", help="count the books, queue nothing")
    args = parser.parse_args()
    settings = get_settings()
    configure_logging(settings.log_level)
    if settings.migration_database_url is None:
        raise SystemExit("KB_MIGRATION_DATABASE_URL is needed: it must see every person's books")
    model = make_provider(settings).model
    books = asyncio.run(
        stale_books(settings.migration_database_url.get_secret_value(), model, args.limit)
    )
    logging.getLogger("kb_api.ingestion").info("books to embed again: %d", len(books))
    if args.dry_run:
        print(f"{len(books)} book(s) have passages from another model than {model}")
        return
    connection = queue_connection(settings.valkey_url.get_secret_value())
    queue = Queue(QUEUE, connection=connection)
    for user_id, document_id in books:
        queue.enqueue(
            REEMBED_JOB,
            str(user_id),
            str(document_id),
            job_id=f"reembed-{document_id}",  # running the command twice queues a book once
            job_timeout=settings.job_timeout_seconds,
            retry=Retry(max=2, interval=[60, 300]),
            failure_ttl=86_400,
            result_ttl=0,
        )
    print(f"queued {len(books)} book(s) for {model}")


if __name__ == "__main__":
    main()
