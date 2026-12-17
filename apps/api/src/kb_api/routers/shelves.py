from uuid import UUID

from fastapi import APIRouter, Response

from kb_api.auth.dependencies import UserDb
from kb_api.library import shelves
from kb_api.library.dependencies import Cursor, Limit, Storage
from kb_api.library.schemas import Shelf, ShelfCreate, ShelfPage, ShelfUpdate

router = APIRouter(tags=["Shelves"])


@router.get("/shelves", operation_id="listShelves", summary="List shelves with document counts")
async def list_shelves(db: UserDb, limit: Limit = 50, cursor: Cursor = None) -> ShelfPage:
    return await shelves.list_page(db, limit, cursor)


@router.post("/shelves", operation_id="createShelf", summary="Create a shelf", status_code=201)
async def create_shelf(db: UserDb, body: ShelfCreate) -> Shelf:
    return await shelves.create(db, body)


@router.patch(
    "/shelves/{shelf_id}",
    operation_id="updateShelf",
    summary="Rename, recolor, change icon or position",
)
async def update_shelf(db: UserDb, shelf_id: UUID, body: ShelfUpdate) -> Shelf:
    return await shelves.update_shelf(db, shelf_id, body)


@router.delete(
    "/shelves/{shelf_id}",
    operation_id="deleteShelf",
    summary="Delete a shelf and every document on it",
    status_code=204,
    response_class=Response,
)
async def delete_shelf(db: UserDb, store: Storage, shelf_id: UUID) -> Response:
    await shelves.delete_shelf(db, store, shelf_id)
    return Response(status_code=204)
