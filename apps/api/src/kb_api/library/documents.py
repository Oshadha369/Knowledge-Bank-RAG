"""Document rules and queries: listing, the upload steps, renaming, moving, links and deletion.

An upload goes in three steps. The person asks for an upload link (`create_upload`): the book is
recorded as `uploading`, its size is reserved from their storage, and a signed link is returned.
The browser sends the file straight to the file store. Then the person says it is done
(`complete`): the file is checked, and the book moves to `processing` (BE-5 does the real reading;
until then a stub marks it `ready`).
"""

from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import ColumnElement, func, select, tuple_, update
from sqlalchemy.ext.asyncio import AsyncSession

from kb_api.config import Settings
from kb_api.db.models import Document as Row
from kb_api.db.models import IngestionJob, Profile
from kb_api.errors import ApiError
from kb_api.library import cursors
from kb_api.library.cleanup import STORAGE_DOWN, remove_documents, upload_key
from kb_api.library.file_types import (
    SNIFF_BYTES,
    FileKind,
    clean_filename,
    display_name,
    kind_of,
    looks_like,
)
from kb_api.library.schemas import (
    Document,
    DocumentPage,
    DocumentStatusResult,
    DocumentUpdate,
    SignedUrl,
    UploadRequest,
    UploadTarget,
    UploadTicket,
)
from kb_api.library.shelves import get as get_shelf
from kb_api.storage import ObjectStore, StorageUnavailable, StoredObject

NOT_FOUND = ApiError(404, "document_not_found", "We could not find that book.")
NOT_READY = ApiError(
    409,
    "document_not_ready",
    "This book is still being prepared. Please try again in a moment.",
)
NOT_FAILED = ApiError(409, "document_not_failed", "Only a book that failed can be tried again.")
INCOMPLETE = ApiError(
    409,
    "upload_incomplete",
    "We didn't receive the whole file. Please upload it again.",
)
QUOTA = ApiError(
    403, "quota_exceeded", "You don't have enough storage left for that file. Delete a book first."
)
MISSING_FILE = "We didn't receive this file. Please delete it and upload it again."


def _wrong_type(kind: FileKind) -> str:
    return (
        f"This doesn't look like a {kind.label} file. Please delete it and upload the right file."
    )


def _escape_like(text: str) -> str:
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


async def get_row(db: AsyncSession, document_id: UUID, *, lock: bool = False) -> Row:
    query = select(Row).where(Row.id == document_id)
    if lock:
        query = query.with_for_update()
    row = (await db.execute(query)).scalar_one_or_none()
    if row is None:
        raise NOT_FOUND
    return row


async def get(db: AsyncSession, document_id: UUID) -> Document:
    return Document.model_validate(await get_row(db, document_id))


async def _page(
    db: AsyncSession, filters: list[ColumnElement[bool]], limit: int, cursor: str | None
) -> DocumentPage:
    after = cursors.decode(cursor, (str, str))
    query = select(Row).where(*filters)
    if after is not None:
        try:
            stamp, last_id = datetime.fromisoformat(str(after[0])), UUID(str(after[1]))
        except ValueError:
            raise cursors.BAD from None
        query = query.where(tuple_(Row.created_at, Row.id) < tuple_(stamp, last_id))
    rows = list(
        (
            await db.execute(query.order_by(Row.created_at.desc(), Row.id.desc()).limit(limit + 1))
        ).scalars()
    )
    items = [Document.model_validate(row) for row in rows[:limit]]
    last = rows[limit - 1] if len(rows) > limit else None
    return DocumentPage(
        items=items,
        next_cursor=cursors.encode([last.created_at.isoformat(), str(last.id)]) if last else None,
    )


async def list_on_shelf(
    db: AsyncSession, shelf_id: UUID, q: str | None, limit: int, cursor: str | None
) -> DocumentPage:
    await get_shelf(db, shelf_id)
    filters: list[ColumnElement[bool]] = [Row.shelf_id == shelf_id]
    if q and q.strip():
        filters.append(Row.name.ilike(f"%{_escape_like(q.strip())}%", escape="\\"))
    return await _page(db, filters, limit, cursor)


async def search(
    db: AsyncSession,
    q: str | None,
    shelf_id: UUID | None,
    status: str | None,
    limit: int,
    cursor: str | None,
) -> DocumentPage:
    filters: list[ColumnElement[bool]] = []
    if q and q.strip():
        filters.append(Row.name.ilike(f"%{_escape_like(q.strip())}%", escape="\\"))
    if shelf_id is not None:
        filters.append(Row.shelf_id == shelf_id)
    if status is not None:
        filters.append(Row.status == status)
    return await _page(db, filters, limit, cursor)


async def create_upload(
    db: AsyncSession,
    store: ObjectStore,
    settings: Settings,
    user_id: UUID,
    body: UploadRequest,
) -> UploadTicket:
    filename = clean_filename(body.filename)
    if not filename:
        raise ApiError(
            422,
            "validation_error",
            "Please check the file name.",
            {"fields": {"filename": "empty"}},
        )
    kind = kind_of(filename, body.mime_type)
    if body.size_bytes > settings.max_file_bytes:
        limit_mb = settings.max_file_bytes // (1024 * 1024)
        raise ApiError(
            422,
            "file_too_large",
            f"That file is too large. The limit is {limit_mb} MB.",
            {"field": "size_bytes"},
        )
    await get_shelf(db, body.shelf_id)

    # One statement checks the limit and takes the space, so two uploads started at once cannot
    # both squeeze in under it.
    reserved = (
        await db.execute(
            update(Profile)
            .where(
                Profile.id == func.app_user_id(),
                Profile.storage_used_bytes + body.size_bytes <= settings.storage_quota_bytes,
            )
            .values(storage_used_bytes=Profile.storage_used_bytes + body.size_bytes)
            .returning(Profile.id)
        )
    ).first()
    if reserved is None:
        raise QUOTA

    document_id = uuid4()
    row = Row(
        id=document_id,
        user_id=user_id,
        shelf_id=body.shelf_id,
        name=display_name(filename),
        original_filename=filename,
        mime_type=kind.content_type,
        size_bytes=body.size_bytes,
        # Made here, never from the file name: nothing the person typed ends up in a storage key.
        storage_key=f"{user_id}/{document_id}/original",
        status="uploading",
    )
    db.add(row)
    await db.flush()
    await db.refresh(row)
    signed = store.sign_upload(
        upload_key(row.storage_key),
        content_type=kind.content_type,
        size=body.size_bytes,
        expires_in=settings.upload_url_seconds,
    )
    return UploadTicket(
        document=Document.model_validate(row),
        upload=UploadTarget(
            url=signed.url,
            method="PUT",
            headers=signed.headers,
            expires_in=signed.expires_in,
        ),
    )


async def update_document(db: AsyncSession, document_id: UUID, body: DocumentUpdate) -> Document:
    row = await get_row(db, document_id, lock=True)
    if body.shelf_id is not None:
        await get_shelf(db, body.shelf_id)
        row.shelf_id = body.shelf_id
    if body.name is not None:
        row.name = body.name
    row.updated_at = func.now()
    await db.flush()
    await db.refresh(row)
    return Document.model_validate(row)


async def delete_document(db: AsyncSession, store: ObjectStore, document_id: UUID) -> None:
    await get_row(db, document_id)
    await remove_documents(db, store, Row.id == document_id)


async def _locate(store: ObjectStore, row: Row) -> tuple[StoredObject | None, StoredObject | None]:
    """The file as the browser left it (staging) and as it is kept (final), if each exists."""
    try:
        return (
            await store.stat(upload_key(row.storage_key)),
            await store.stat(row.storage_key),
        )
    except StorageUnavailable:
        raise STORAGE_DOWN from None


async def _check_and_keep(
    store: ObjectStore, row: Row, staged: StoredObject | None, kept: StoredObject | None
) -> str | None:
    """Why the file cannot be used, or None once it is checked and in its final place.

    The browser only ever writes to the staging key, whose signed link may stay valid for minutes.
    The file is checked there and then copied, only if it is still the one that was checked, to the
    final key, which no link can write to. So nothing can change a file after it was approved.
    """
    kind = kind_of(row.original_filename, row.mime_type)
    source = staged if staged is not None else kept
    if source is None or source.size != row.size_bytes:
        return MISSING_FILE
    key = upload_key(row.storage_key) if staged is not None else row.storage_key
    try:
        start = await store.read_start(key, SNIFF_BYTES)
        if not looks_like(kind, start):
            return _wrong_type(kind)
        if staged is not None:
            await store.copy(key, row.storage_key, if_etag=staged.etag)
            await store.delete([key])
    except StorageUnavailable:
        raise STORAGE_DOWN from None
    return None


async def _start_processing(db: AsyncSession, row: Row) -> None:
    row.status = "processing"
    row.error_message = None
    row.updated_at = func.now()
    db.add(IngestionJob(document_id=row.id, status="queued"))
    await db.flush()


async def complete(
    db: AsyncSession, store: ObjectStore, document_id: UUID
) -> tuple[DocumentStatusResult, bool]:
    """Checks the uploaded file. Returns the status, and whether processing must be started now.

    Safe to repeat: the row is locked, and only the call that finds it `uploading` changes it.
    """
    row = await get_row(db, document_id, lock=True)
    if row.status != "uploading":
        return DocumentStatusResult(id=row.id, status=row.status), False
    staged, kept = await _locate(store, row)
    here = staged or kept
    if here is None or here.size < row.size_bytes:
        raise INCOMPLETE
    problem = await _check_and_keep(store, row, staged, kept)
    if problem is not None:
        row.status = "failed"
        row.error_message = problem
        row.updated_at = func.now()
        return DocumentStatusResult(id=row.id, status="failed"), False
    await _start_processing(db, row)
    return DocumentStatusResult(id=row.id, status="processing"), True


async def retry(
    db: AsyncSession, store: ObjectStore, document_id: UUID
) -> tuple[DocumentStatusResult, bool]:
    row = await get_row(db, document_id, lock=True)
    if row.status != "failed":
        raise NOT_FAILED
    staged, kept = await _locate(store, row)
    problem = await _check_and_keep(store, row, staged, kept)
    if problem is not None:
        row.error_message = problem
        row.updated_at = func.now()
        return DocumentStatusResult(id=row.id, status="failed"), False
    await _start_processing(db, row)
    return DocumentStatusResult(id=row.id, status="processing"), True


async def view_url(
    db: AsyncSession, store: ObjectStore, settings: Settings, document_id: UUID
) -> SignedUrl:
    row = await get_row(db, document_id)
    if row.status != "ready" or not row.pdf_storage_key:
        raise NOT_READY
    url = store.sign_download(
        row.pdf_storage_key,
        expires_in=settings.view_url_seconds,
        content_type="application/pdf",
        filename=None,
    )
    return SignedUrl(url=url, expires_in=settings.view_url_seconds)


async def download_url(
    db: AsyncSession, store: ObjectStore, settings: Settings, document_id: UUID
) -> SignedUrl:
    row = await get_row(db, document_id)
    if row.status == "uploading":
        raise NOT_READY
    url = store.sign_download(
        row.storage_key,
        expires_in=settings.view_url_seconds,
        content_type=row.mime_type,
        filename=row.original_filename,
    )
    return SignedUrl(url=url, expires_in=settings.view_url_seconds)
