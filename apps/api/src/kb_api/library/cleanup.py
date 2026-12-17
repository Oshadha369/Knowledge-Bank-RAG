"""Removing books completely: their files first, then their rows, then the storage they used.

Files go first on purpose. If the rows were deleted first and the file service failed, the files
would be left behind with nothing pointing to them. This way a failure leaves the book in place,
and trying again finishes the job (deleting a file that is already gone is not an error).
"""

from sqlalchemy import ColumnElement, delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from kb_api.db.models import Document, Profile
from kb_api.errors import ApiError
from kb_api.storage import ObjectStore, StorageUnavailable


def upload_key(storage_key: str) -> str:
    """Where the browser puts the file first. It is checked there, then copied to `storage_key`, so
    a link that is still valid cannot change a file that was already checked."""
    # Under its own prefix so a bucket rule can expire strays: a link that outlives its book
    # can still write here, and nothing else.
    return "staging/" + storage_key.removesuffix("/original")


def view_key(storage_key: str) -> str:
    """Where the PDF made from a Word, Excel, PowerPoint, text or Markdown file is kept."""
    return storage_key.removesuffix("/original") + "/view.pdf"


STORAGE_DOWN = ApiError(
    503, "storage_unavailable", "We couldn't reach the file storage. Please try again in a moment."
)


async def remove_documents(db: AsyncSession, store: ObjectStore, where: ColumnElement[bool]) -> int:
    """Removes every document matching `where` (the person's own, as the database only shows
    those). Returns how many bytes of storage were given back."""
    rows = (
        await db.execute(
            select(Document.id, Document.size_bytes, Document.storage_key, Document.pdf_storage_key)
            .where(where)
            .with_for_update()
        )
    ).all()
    if not rows:
        return 0
    keys = sorted(
        {
            key
            for row in rows
            for key in (
                row.storage_key,
                upload_key(row.storage_key),
                view_key(row.storage_key),
                row.pdf_storage_key,
            )
            if key
        }
    )
    try:
        await store.delete(keys)
    except StorageUnavailable:
        raise STORAGE_DOWN from None
    ids = [row.id for row in rows]
    await db.execute(delete(Document).where(Document.id.in_(ids)))
    freed = sum(int(row.size_bytes) for row in rows)
    await release_storage(db, freed)
    return freed


async def release_storage(db: AsyncSession, size: int) -> None:
    await db.execute(
        update(Profile)
        .where(Profile.id == func.app_user_id())
        .values(storage_used_bytes=func.greatest(0, Profile.storage_used_bytes - size))
    )
