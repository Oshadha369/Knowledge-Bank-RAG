"""Reading one book, start to finish. Safe to run again: a second run replaces the first one's
passages and PDF, so a retry never doubles anything.

Steps: take the stored file, make the PDF the viewer shows (a PDF is shown as it is; anything else
is converted), read the text of every page, cut it into passages that stay inside one page, and
save them; then give each passage its vector (`embedding.py`) and only then mark the book ready,
so "ready" means it can be searched. Failures that trying again cannot fix end the book as
`failed` with a plain-language reason and keep the original; failures outside the book (storage,
database, the embedding model being busy) are retried, and a retry skips what is already saved.
"""

import logging
import time
from dataclasses import dataclass
from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import delete, func, insert, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from kb_api.db.engine import user_session
from kb_api.db.models import Document, DocumentChunk, IngestionJob
from kb_api.embeddings import ProviderBusy, ProviderRejected
from kb_api.ingestion import office, pdf
from kb_api.ingestion.chunking import chunk_pages
from kb_api.ingestion.embedding import embed_pending, job_deadline
from kb_api.ingestion.errors import Transient, Unreadable
from kb_api.ingestion.runtime import Runtime
from kb_api.library.cleanup import view_key
from kb_api.library.file_types import KINDS
from kb_api.storage import StorageUnavailable

log = logging.getLogger("kb_api.ingestion")

PDF_TYPE = "application/pdf"
STORAGE_PROBLEM = (
    "We couldn't finish reading this book because of a temporary problem. "
    "Please try again in a moment."
)
TOOK_TOO_LONG = (
    "Reading this book took too long or needed too much memory. Please try again, "
    "or upload a smaller file. Your original file is kept."
)
EMBED_BUSY = (
    "We couldn't finish getting this book ready for questions because the helper is busy. "
    "Please try again in a moment."
)
EMBED_DAILY_LIMIT = (
    "We couldn't finish getting this book ready because today's AI allowance is used up. "
    "Your book is kept and what was done is saved. Please try again after it resets "
    "(see AI usage)."
)
EMBED_FAILED = (
    "We couldn't get this book ready for questions. Your original file is kept. "
    "Please try again later."
)
INSERT_BATCH = 500


@dataclass(frozen=True)
class _Book:
    storage_key: str
    extension: str
    mime_type: str
    name: str
    saved: bool  # an earlier try already saved the passages: only the vectors are missing


async def process_document(
    runtime: Runtime, user_id: UUID, document_id: UUID, *, last_attempt: bool
) -> None:
    """Reads the book. Raises Transient for a problem worth another try, unless this is the last."""
    started = time.monotonic()
    book = await _begin(runtime, user_id, document_id)
    if book is None:
        return  # deleted, or already finished by an earlier run
    if not book.saved:
        made_view = False
        try:
            pages, shown_key, made_view = await _read(runtime, user_id, document_id, book)
        except Unreadable as problem:
            await _fail(runtime, user_id, document_id, problem.message, internal="unreadable")
            return
        except (Transient, StorageUnavailable) as problem:
            await _retry_or_fail(
                runtime, user_id, document_id, problem, STORAGE_PROBLEM, last_attempt
            )
            return
        kept = await _save(runtime, user_id, document_id, pages, shown_key)
        if not kept:
            if made_view:
                # The book was deleted while it was being read: do not leave its PDF behind.
                try:
                    await runtime.store.delete([shown_key])
                except StorageUnavailable:
                    log.warning("could not remove the PDF of a deleted book")
            return
    try:
        await embed_pending(
            runtime, user_id, document_id, book.name, deadline=job_deadline(runtime, started)
        )
    except ProviderBusy as problem:
        if problem.daily_limit:
            # A day's allowance cannot come back in seconds: waiting and retrying only wastes the
            # job. End the book now; "Try again" continues where this stopped.
            await _fail(runtime, user_id, document_id, EMBED_DAILY_LIMIT, internal="daily_limit")
            return
        await _retry_or_fail(runtime, user_id, document_id, problem, EMBED_BUSY, last_attempt)
        return
    except ProviderRejected:
        await _fail(runtime, user_id, document_id, EMBED_FAILED, internal="embedding_rejected")
        return
    await _finish(runtime, user_id, document_id)


async def _retry_or_fail(
    runtime: Runtime,
    user_id: UUID,
    document_id: UUID,
    problem: Exception,
    message: str,
    last_attempt: bool,
) -> None:
    """A problem outside the book: try again later, and end the book only on the last try."""
    if not last_attempt:
        raise Transient(type(problem).__name__) from None
    await _fail(runtime, user_id, document_id, message, internal=type(problem).__name__)


async def fail_document(
    runtime: Runtime, user_id: UUID, document_id: UUID, message: str, *, internal: str
) -> None:
    await _fail(runtime, user_id, document_id, message, internal=internal)


async def _begin(runtime: Runtime, user_id: UUID, document_id: UUID) -> _Book | None:
    async with user_session(runtime.factory, user_id) as db:
        row = (
            await db.execute(select(Document).where(Document.id == document_id).with_for_update())
        ).scalar_one_or_none()
        if row is None or row.status != "processing":
            return None
        job = await _open_job(db, document_id)
        job.status = "running"
        job.attempts = min(3, job.attempts + 1)
        job.started_at = datetime.now(UTC)
        extension = row.original_filename.rsplit(".", 1)[-1].lower()
        saved = row.page_count is not None and row.pdf_storage_key is not None
        return _Book(row.storage_key, extension, row.mime_type, row.name, saved)


async def _open_job(db: AsyncSession, document_id: UUID) -> IngestionJob:
    job = (
        await db.execute(
            select(IngestionJob)
            .where(IngestionJob.document_id == document_id, IngestionJob.status != "succeeded")
            .order_by(IngestionJob.started_at.desc().nullsfirst())
            .limit(1)
        )
    ).scalar_one_or_none()
    if job is None:
        job = IngestionJob(document_id=document_id, status="queued", attempts=0)
        db.add(job)
        await db.flush()
    return job


async def _read(
    runtime: Runtime, user_id: UUID, document_id: UUID, book: _Book
) -> tuple[list[str], str, bool]:
    """The text of each page, the key of the PDF to show, and whether this run made that PDF."""
    settings = runtime.settings
    data = await runtime.store.download(book.storage_key, max_bytes=settings.max_file_bytes)
    kind = KINDS.get(book.extension)
    if kind is None:  # cannot happen for a book that passed the upload checks
        raise Unreadable(pdf.DAMAGED)
    if book.mime_type == PDF_TYPE:
        pdf_bytes, shown_key, made = data, book.storage_key, False
    else:
        if book.extension in office.REQUIRED_PART:
            office.check_archive(data, book.extension)
        pdf_bytes = await runtime.converter.to_pdf(data, book.extension)
        shown_key = view_key(book.storage_key)
        await runtime.store.upload(shown_key, pdf_bytes, content_type=PDF_TYPE)
        made = True
    try:
        pages = pdf.extract_pages(
            pdf_bytes, max_pages=settings.max_pages, max_chars=settings.max_text_chars
        )
        if pdf.has_no_readable_text(pages):
            raise Unreadable(pdf.SCAN if book.mime_type == PDF_TYPE else pdf.NO_TEXT)
    except Unreadable:
        if made:
            # The converted PDF is of no use; the original stays.
            try:
                await runtime.store.delete([shown_key])
            except StorageUnavailable:
                log.warning("could not remove an unused PDF")
        raise
    return pages, shown_key, made


async def _save(
    runtime: Runtime, user_id: UUID, document_id: UUID, pages: list[str], shown_key: str
) -> bool:
    chunks = chunk_pages(pages)
    async with user_session(runtime.factory, user_id) as db:
        row = (
            await db.execute(select(Document).where(Document.id == document_id).with_for_update())
        ).scalar_one_or_none()
        if row is None or row.status != "processing":
            return False
        await db.execute(delete(DocumentChunk).where(DocumentChunk.document_id == document_id))
        for start in range(0, len(chunks), INSERT_BATCH):
            await db.execute(
                insert(DocumentChunk),
                [
                    {
                        "user_id": user_id,
                        "document_id": document_id,
                        "chunk_index": start + offset,
                        "content": chunk.text,
                        "page_start": chunk.page,
                        "page_end": chunk.page,
                    }
                    for offset, chunk in enumerate(chunks[start : start + INSERT_BATCH])
                ],
            )
        # Still "processing": the book is ready once its passages have vectors.
        row.page_count = len(pages)
        row.pdf_storage_key = shown_key
        row.updated_at = func.now()
        return True


async def _finish(runtime: Runtime, user_id: UUID, document_id: UUID) -> None:
    async with user_session(runtime.factory, user_id) as db:
        row = (
            await db.execute(select(Document).where(Document.id == document_id).with_for_update())
        ).scalar_one_or_none()
        if row is None or row.status != "processing":
            return
        row.status = "ready"
        row.error_message = None
        row.updated_at = func.now()
        await _finish_job(db, document_id, "succeeded", None)


async def _fail(
    runtime: Runtime, user_id: UUID, document_id: UUID, message: str, *, internal: str
) -> None:
    async with user_session(runtime.factory, user_id) as db:
        result = await db.execute(
            update(Document)
            .where(Document.id == document_id, Document.status == "processing")
            .values(status="failed", error_message=message, updated_at=func.now())
        )
        if result.rowcount:  # type: ignore[attr-defined]
            await _finish_job(db, document_id, "failed", internal)


async def _finish_job(db: AsyncSession, document_id: UUID, status: str, error: str | None) -> None:
    await db.execute(
        update(IngestionJob)
        .where(
            IngestionJob.document_id == document_id, IngestionJob.status.in_(("queued", "running"))
        )
        .values(status=status, error=error, finished_at=datetime.now(UTC))
    )
