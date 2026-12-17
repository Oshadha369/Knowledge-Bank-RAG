"""Reading one book, start to finish. Safe to run again: a second run replaces the first one's
passages and PDF, so a retry never doubles anything.

Steps: take the stored file, make the PDF the viewer shows (a PDF is shown as it is; anything else
is converted), read the text of every page, cut it into passages that stay inside one page, and
save them. Failures that trying again cannot fix end the book as `failed` with a plain-language
reason and keep the original; failures outside the book (storage, database) are retried.
"""

import logging
from dataclasses import dataclass
from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import delete, func, insert, select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from kb_api.config import Settings
from kb_api.db.engine import user_session
from kb_api.db.models import Document, DocumentChunk, IngestionJob
from kb_api.ingestion import office, pdf
from kb_api.ingestion.chunking import chunk_pages
from kb_api.ingestion.convert import Converter
from kb_api.ingestion.errors import Transient, Unreadable
from kb_api.library.cleanup import view_key
from kb_api.library.file_types import KINDS
from kb_api.storage import ObjectStore, StorageUnavailable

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
INSERT_BATCH = 500


@dataclass(frozen=True)
class Runtime:
    """What reading a book needs from the outside world."""

    factory: async_sessionmaker[AsyncSession]
    store: ObjectStore
    converter: Converter
    settings: Settings


@dataclass(frozen=True)
class _Book:
    storage_key: str
    extension: str
    mime_type: str


async def process_document(
    runtime: Runtime, user_id: UUID, document_id: UUID, *, last_attempt: bool
) -> None:
    """Reads the book. Raises Transient for a problem worth another try, unless this is the last."""
    book = await _begin(runtime, user_id, document_id)
    if book is None:
        return  # deleted, or already finished by an earlier run
    made_view = False
    try:
        pages, shown_key, made_view = await _read(runtime, user_id, document_id, book)
    except Unreadable as problem:
        await _fail(runtime, user_id, document_id, problem.message, internal="unreadable")
        return
    except (Transient, StorageUnavailable) as problem:
        if not last_attempt:
            raise Transient(type(problem).__name__) from None
        await _fail(runtime, user_id, document_id, STORAGE_PROBLEM, internal=type(problem).__name__)
        return
    kept = await _save(runtime, user_id, document_id, pages, shown_key)
    if not kept and made_view:
        # The book was deleted while it was being read: do not leave its PDF behind.
        try:
            await runtime.store.delete([shown_key])
        except StorageUnavailable:
            log.warning("could not remove the PDF of a deleted book")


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
        return _Book(row.storage_key, extension, row.mime_type)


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
        row.status = "ready"
        row.error_message = None
        row.page_count = len(pages)
        row.pdf_storage_key = shown_key
        row.updated_at = func.now()
        await _finish_job(db, document_id, "succeeded", None)
        return True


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
