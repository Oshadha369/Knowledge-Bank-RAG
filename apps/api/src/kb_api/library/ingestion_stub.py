"""A stand-in for the real reader (BE-5). It only moves a book from `processing` to `ready`.

It does not read the file, find pages or search text. It is replaced in BE-5 by a queue and worker;
until then it runs right after the response is sent, so a restart at that moment would leave a book
stuck in `processing` (retry is not offered for it). That is acceptable only because nothing real
depends on it yet.
"""

import logging
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from kb_api.db.engine import user_session
from kb_api.db.models import Document, IngestionJob

log = logging.getLogger("kb_api.ingestion")

FAILED_MESSAGE = "Something went wrong while reading this book. You can try again."


async def run(factory: async_sessionmaker[AsyncSession], user_id: UUID, document_id: UUID) -> None:
    try:
        async with user_session(factory, user_id) as db:
            row = (
                await db.execute(
                    select(Document).where(Document.id == document_id).with_for_update()
                )
            ).scalar_one_or_none()
            if row is None or row.status != "processing":
                return  # deleted or changed since: nothing to do
            row.status = "ready"
            # A PDF is shown as it is. Other formats get their PDF from the real reader in BE-5.
            row.pdf_storage_key = row.storage_key if row.mime_type == "application/pdf" else None
            await db.execute(
                update(IngestionJob)
                .where(IngestionJob.document_id == document_id, IngestionJob.status == "queued")
                .values(status="succeeded")
            )
    except Exception:
        log.exception("stub ingestion failed", extra={"document_id": str(document_id)})
        async with user_session(factory, user_id) as db:
            await db.execute(
                update(Document)
                .where(Document.id == document_id, Document.status == "processing")
                .values(status="failed", error_message=FAILED_MESSAGE)
            )
