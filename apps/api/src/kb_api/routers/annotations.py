from uuid import UUID

from fastapi import APIRouter, Response

from kb_api.annotations import service
from kb_api.annotations.schemas import (
    Bookmark,
    BookmarkCreate,
    BookmarkPage,
    Highlight,
    HighlightCreate,
    HighlightPage,
    HighlightUpdate,
    Note,
    NoteCreate,
    NotePage,
    NoteUpdate,
    ReadingState,
    ReadingStateInput,
)
from kb_api.auth.dependencies import UserDb
from kb_api.library.dependencies import Cursor, Limit

router = APIRouter(tags=["Annotations"])


@router.get(
    "/documents/{id}/highlights",
    operation_id="listHighlights",
    summary="List the highlights of a document",
)
async def list_highlights(
    db: UserDb, id: UUID, limit: Limit = 50, cursor: Cursor = None
) -> HighlightPage:
    return await service.list_highlights(db, id, limit, cursor)


@router.post(
    "/documents/{id}/highlights",
    operation_id="createHighlight",
    summary="Create a highlight",
    status_code=201,
)
async def create_highlight(db: UserDb, id: UUID, body: HighlightCreate) -> Highlight:
    return await service.create_highlight(db, id, body)


@router.patch(
    "/highlights/{id}",
    operation_id="updateHighlight",
    summary="Change the color or note of a highlight",
)
async def update_highlight(db: UserDb, id: UUID, body: HighlightUpdate) -> Highlight:
    return await service.update_highlight(db, id, body)


@router.delete(
    "/highlights/{id}",
    operation_id="deleteHighlight",
    summary="Delete a highlight",
    status_code=204,
    response_class=Response,
)
async def delete_highlight(db: UserDb, id: UUID) -> Response:
    await service.delete_highlight(db, id)
    return Response(status_code=204)


@router.get(
    "/documents/{id}/bookmarks",
    operation_id="listBookmarks",
    summary="List the bookmarks of a document",
)
async def list_bookmarks(
    db: UserDb, id: UUID, limit: Limit = 50, cursor: Cursor = None
) -> BookmarkPage:
    return await service.list_bookmarks(db, id, limit, cursor)


@router.post(
    "/documents/{id}/bookmarks",
    operation_id="createBookmark",
    summary="Bookmark a page",
    status_code=201,
)
async def create_bookmark(db: UserDb, id: UUID, body: BookmarkCreate) -> Bookmark:
    return await service.create_bookmark(db, id, body)


@router.delete(
    "/bookmarks/{id}",
    operation_id="deleteBookmark",
    summary="Delete a bookmark",
    status_code=204,
    response_class=Response,
)
async def delete_bookmark(db: UserDb, id: UUID) -> Response:
    await service.delete_bookmark(db, id)
    return Response(status_code=204)


@router.get("/notes", operation_id="listNotes", summary="List short notes")
async def list_notes(
    db: UserDb, document_id: UUID | None = None, limit: Limit = 50, cursor: Cursor = None
) -> NotePage:
    return await service.list_notes(db, document_id, limit, cursor)


@router.post(
    "/notes",
    operation_id="createNote",
    summary="Create a note, for a document or for the whole library",
    status_code=201,
)
async def create_note(db: UserDb, body: NoteCreate) -> Note:
    return await service.create_note(db, body)


@router.patch("/notes/{id}", operation_id="updateNote", summary="Edit a note")
async def update_note(db: UserDb, id: UUID, body: NoteUpdate) -> Note:
    return await service.update_note(db, id, body)


@router.delete(
    "/notes/{id}",
    operation_id="deleteNote",
    summary="Delete a note",
    status_code=204,
    response_class=Response,
)
async def delete_note(db: UserDb, id: UUID) -> Response:
    await service.delete_note(db, id)
    return Response(status_code=204)


@router.get(
    "/documents/{id}/reading-state",
    operation_id="getReadingState",
    summary="Last page and zoom of a document",
)
async def get_reading_state(db: UserDb, id: UUID) -> ReadingState:
    return await service.get_reading_state(db, id)


@router.put(
    "/documents/{id}/reading-state",
    operation_id="saveReadingState",
    summary="Save the last page and zoom of a document",
)
async def save_reading_state(db: UserDb, id: UUID, body: ReadingStateInput) -> ReadingState:
    return await service.save_reading_state(db, id, body)
