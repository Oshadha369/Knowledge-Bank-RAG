from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Query, Request, Response

from kb_api.auth.dependencies import CurrentUser, UserDb
from kb_api.library import documents, ingestion_stub
from kb_api.library.dependencies import AppSettings, Cursor, Limit, Storage
from kb_api.library.schemas import (
    Document,
    DocumentPage,
    DocumentStatus,
    DocumentStatusResult,
    DocumentUpdate,
    SignedUrl,
    UploadRequest,
    UploadTicket,
)

router = APIRouter(tags=["Documents"])

NameFilter = Annotated[str | None, Query(max_length=200)]


@router.get(
    "/shelves/{shelf_id}/documents",
    operation_id="listShelfDocuments",
    summary="List the documents on a shelf, newest first",
)
async def list_shelf_documents(
    db: UserDb,
    shelf_id: UUID,
    q: NameFilter = None,
    limit: Limit = 50,
    cursor: Cursor = None,
) -> DocumentPage:
    return await documents.list_on_shelf(db, shelf_id, q, limit, cursor)


@router.get(
    "/search",
    operation_id="searchDocuments",
    summary="Find documents across the library by name",
)
async def search_documents(
    db: UserDb,
    q: NameFilter = None,
    shelf_id: UUID | None = None,
    status: DocumentStatus | None = None,
    limit: Limit = 50,
    cursor: Cursor = None,
) -> DocumentPage:
    return await documents.search(db, q, shelf_id, status, limit, cursor)


@router.post(
    "/documents/upload-url",
    operation_id="createUpload",
    summary="Create a document record and get a pre-signed upload URL",
    status_code=201,
)
async def create_upload(
    db: UserDb, who: CurrentUser, store: Storage, settings: AppSettings, body: UploadRequest
) -> UploadTicket:
    return await documents.create_upload(db, store, settings, who.user_id, body)


@router.get("/documents/{id}", operation_id="getDocument", summary="Document details and status")
async def get_document(db: UserDb, id: UUID) -> Document:
    return await documents.get(db, id)


@router.patch(
    "/documents/{id}",
    operation_id="updateDocument",
    summary="Rename a document or move it to another shelf",
)
async def update_document(db: UserDb, id: UUID, body: DocumentUpdate) -> Document:
    return await documents.update_document(db, id, body)


@router.delete(
    "/documents/{id}",
    operation_id="deleteDocument",
    summary="Delete a document, its file, search data and annotations",
    status_code=204,
    response_class=Response,
)
async def delete_document(db: UserDb, store: Storage, id: UUID) -> Response:
    await documents.delete_document(db, store, id)
    return Response(status_code=204)


@router.post(
    "/documents/{id}/complete",
    operation_id="completeUpload",
    summary="Tell the API the file upload finished; starts processing",
    status_code=202,
)
async def complete_upload(
    request: Request,
    background: BackgroundTasks,
    db: UserDb,
    who: CurrentUser,
    store: Storage,
    id: UUID,
) -> DocumentStatusResult:
    result, started = await documents.complete(db, store, id)
    if started:
        background.add_task(ingestion_stub.run, request.app.state.database, who.user_id, id)
    return result


@router.post(
    "/documents/{id}/retry",
    operation_id="retryDocument",
    summary="Retry processing of a failed document",
    status_code=202,
)
async def retry_document(
    request: Request,
    background: BackgroundTasks,
    db: UserDb,
    who: CurrentUser,
    store: Storage,
    id: UUID,
) -> DocumentStatusResult:
    result, started = await documents.retry(db, store, id)
    if started:
        background.add_task(ingestion_stub.run, request.app.state.database, who.user_id, id)
    return result


@router.get(
    "/documents/{id}/view-url",
    operation_id="getViewUrl",
    summary="Short-lived URL of the PDF the viewer shows",
)
async def get_view_url(db: UserDb, store: Storage, settings: AppSettings, id: UUID) -> SignedUrl:
    return await documents.view_url(db, store, settings, id)


@router.get(
    "/documents/{id}/download-url",
    operation_id="getDownloadUrl",
    summary="Short-lived URL of the original file",
)
async def get_download_url(
    db: UserDb, store: Storage, settings: AppSettings, id: UUID
) -> SignedUrl:
    return await documents.download_url(db, store, settings, id)
