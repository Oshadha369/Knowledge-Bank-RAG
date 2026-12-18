"""Highlights, bookmarks, notes and reading state.

The database shows only the signed-in person's rows (row-level security), and an annotation can
only point at a book of the same person (a composite foreign key), so another person's book or
annotation is simply "not found".
"""

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, delete, func, select, true, tuple_
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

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
from kb_api.db.models import Bookmark as BookmarkRow
from kb_api.db.models import Highlight as HighlightRow
from kb_api.db.models import Note as NoteRow
from kb_api.db.models import ReadingState as ReadingRow
from kb_api.errors import ApiError
from kb_api.library import cursors
from kb_api.library.documents import get_row as get_document

HIGHLIGHT_NOT_FOUND = ApiError(404, "highlight_not_found", "We could not find that highlight.")
BOOKMARK_NOT_FOUND = ApiError(404, "bookmark_not_found", "We could not find that bookmark.")
NOTE_NOT_FOUND = ApiError(404, "note_not_found", "We could not find that note.")
# Generous, but not endless: nothing else limits how much a person may write.
MAX_HIGHLIGHTS_PER_BOOK = 5_000
MAX_BOOKMARKS_PER_BOOK = 1_000
MAX_NOTES = 5_000
LIMIT_REACHED = ApiError(
    409, "limit_reached", "You have reached the most of these you can keep. Please delete some."
)
BOOKMARK_EXISTS = ApiError(409, "bookmark_exists", "This page already has a bookmark.")


def _beyond_the_end(field: str, pages: int) -> ApiError:
    return ApiError(
        422,
        "validation_error",
        f"This book has only {pages} pages.",
        {"fields": {field: f"must be at most {pages}"}},
    )


async def _check_page(db: AsyncSession, document_id: UUID, page: int, field: str) -> None:
    """The book must be the person's own, and the page must exist once its length is known."""
    document = await get_document(db, document_id)
    if document.page_count is not None and page > document.page_count:
        raise _beyond_the_end(field, document.page_count)


def _in_range(page: str | int) -> None:
    """A page number in a cursor must fit the database's integer, or it would be a 500."""
    if not isinstance(page, int) or not 0 <= page < 2**31:
        raise cursors.BAD


async def _check_room(db: AsyncSession, where: ColumnElement[bool], column: Any, most: int) -> None:
    count = (await db.execute(select(func.count(column)).where(where))).scalar_one()
    if int(count) >= most:
        raise LIMIT_REACHED


def _stamp(values: list[str | int], at: int, last: int) -> tuple[datetime, UUID]:
    try:
        return datetime.fromisoformat(str(values[at])), UUID(str(values[last]))
    except ValueError:
        raise cursors.BAD from None


# Highlights


async def list_highlights(
    db: AsyncSession, document_id: UUID, limit: int, cursor: str | None
) -> HighlightPage:
    await get_document(db, document_id)
    after = cursors.decode(cursor, (int, str, str))
    query = select(HighlightRow).where(HighlightRow.document_id == document_id)
    if after is not None:
        position = _stamp(after, 1, 2)
        _in_range(after[0])
        query = query.where(
            tuple_(HighlightRow.page, HighlightRow.created_at, HighlightRow.id)
            > tuple_(int(after[0]), position[0], position[1])
        )
    rows = list(
        (
            await db.execute(
                query.order_by(HighlightRow.page, HighlightRow.created_at, HighlightRow.id).limit(
                    limit + 1
                )
            )
        ).scalars()
    )
    last = rows[limit - 1] if len(rows) > limit else None
    return HighlightPage(
        items=[Highlight.model_validate(row) for row in rows[:limit]],
        next_cursor=(
            cursors.encode([last.page, last.created_at.isoformat(), str(last.id)]) if last else None
        ),
    )


async def create_highlight(db: AsyncSession, document_id: UUID, body: HighlightCreate) -> Highlight:
    await _check_page(db, document_id, body.page, "page")
    await _check_room(
        db, HighlightRow.document_id == document_id, HighlightRow.id, MAX_HIGHLIGHTS_PER_BOOK
    )
    row = HighlightRow(
        user_id=func.app_user_id(),
        document_id=document_id,
        page=body.page,
        rects=[rect.model_dump() for rect in body.rects],
        color=body.color,
        text_excerpt=body.text_excerpt,
        note=body.note,
    )
    db.add(row)
    await db.flush()
    await db.refresh(row)
    return Highlight.model_validate(row)


async def _highlight(db: AsyncSession, highlight_id: UUID) -> HighlightRow:
    row = (
        await db.execute(select(HighlightRow).where(HighlightRow.id == highlight_id))
    ).scalar_one_or_none()
    if row is None:
        raise HIGHLIGHT_NOT_FOUND
    return row


async def update_highlight(
    db: AsyncSession, highlight_id: UUID, body: HighlightUpdate
) -> Highlight:
    row = await _highlight(db, highlight_id)
    if body.color is not None:
        row.color = body.color
    if "note" in body.model_fields_set:
        row.note = body.note
    row.updated_at = func.now()
    await db.flush()
    await db.refresh(row)
    return Highlight.model_validate(row)


async def delete_highlight(db: AsyncSession, highlight_id: UUID) -> None:
    await _highlight(db, highlight_id)
    await db.execute(delete(HighlightRow).where(HighlightRow.id == highlight_id))


# Bookmarks


async def list_bookmarks(
    db: AsyncSession, document_id: UUID, limit: int, cursor: str | None
) -> BookmarkPage:
    await get_document(db, document_id)
    after = cursors.decode(cursor, (int, str))
    query = select(BookmarkRow).where(BookmarkRow.document_id == document_id)
    if after is not None:
        try:
            last_page, last_id = int(after[0]), UUID(str(after[1]))
        except ValueError:
            raise cursors.BAD from None
        _in_range(last_page)
        query = query.where(tuple_(BookmarkRow.page, BookmarkRow.id) > tuple_(last_page, last_id))
    rows = list(
        (
            await db.execute(query.order_by(BookmarkRow.page, BookmarkRow.id).limit(limit + 1))
        ).scalars()
    )
    last = rows[limit - 1] if len(rows) > limit else None
    return BookmarkPage(
        items=[Bookmark.model_validate(row) for row in rows[:limit]],
        next_cursor=cursors.encode([last.page, str(last.id)]) if last else None,
    )


async def create_bookmark(db: AsyncSession, document_id: UUID, body: BookmarkCreate) -> Bookmark:
    await _check_page(db, document_id, body.page, "page")
    await _check_room(
        db, BookmarkRow.document_id == document_id, BookmarkRow.id, MAX_BOOKMARKS_PER_BOOK
    )
    row = BookmarkRow(
        user_id=func.app_user_id(),
        document_id=document_id,
        page=body.page,
        label=body.label or None,
    )
    db.add(row)
    try:
        await db.flush()
    except IntegrityError:
        raise BOOKMARK_EXISTS from None
    await db.refresh(row)
    return Bookmark.model_validate(row)


async def delete_bookmark(db: AsyncSession, bookmark_id: UUID) -> None:
    found = (
        await db.execute(select(BookmarkRow.id).where(BookmarkRow.id == bookmark_id))
    ).scalar_one_or_none()
    if found is None:
        raise BOOKMARK_NOT_FOUND
    await db.execute(delete(BookmarkRow).where(BookmarkRow.id == bookmark_id))


# Notes


async def list_notes(
    db: AsyncSession, document_id: UUID | None, limit: int, cursor: str | None
) -> NotePage:
    after = cursors.decode(cursor, (str, str))
    query = select(NoteRow)
    if document_id is not None:
        query = query.where(NoteRow.document_id == document_id)
    if after is not None:
        position = _stamp(after, 0, 1)
        query = query.where(tuple_(NoteRow.updated_at, NoteRow.id) < tuple_(*position))
    rows = list(
        (
            await db.execute(
                query.order_by(NoteRow.updated_at.desc(), NoteRow.id.desc()).limit(limit + 1)
            )
        ).scalars()
    )
    last = rows[limit - 1] if len(rows) > limit else None
    return NotePage(
        items=[Note.model_validate(row) for row in rows[:limit]],
        next_cursor=cursors.encode([last.updated_at.isoformat(), str(last.id)]) if last else None,
    )


async def create_note(db: AsyncSession, body: NoteCreate) -> Note:
    if body.document_id is not None:
        await get_document(db, body.document_id)
    await _check_room(db, true(), NoteRow.id, MAX_NOTES)
    row = NoteRow(
        user_id=func.app_user_id(),
        document_id=body.document_id,
        title=body.title or None,
        content=body.content,
    )
    db.add(row)
    await db.flush()
    await db.refresh(row)
    return Note.model_validate(row)


async def _note(db: AsyncSession, note_id: UUID) -> NoteRow:
    row = (await db.execute(select(NoteRow).where(NoteRow.id == note_id))).scalar_one_or_none()
    if row is None:
        raise NOTE_NOT_FOUND
    return row


async def update_note(db: AsyncSession, note_id: UUID, body: NoteUpdate) -> Note:
    row = await _note(db, note_id)
    if "title" in body.model_fields_set:
        row.title = body.title or None
    if body.content is not None:
        row.content = body.content
    row.updated_at = func.now()
    await db.flush()
    await db.refresh(row)
    return Note.model_validate(row)


async def delete_note(db: AsyncSession, note_id: UUID) -> None:
    await _note(db, note_id)
    await db.execute(delete(NoteRow).where(NoteRow.id == note_id))


# Reading state


async def get_reading_state(db: AsyncSession, document_id: UUID) -> ReadingState:
    await get_document(db, document_id)
    row = (
        await db.execute(select(ReadingRow).where(ReadingRow.document_id == document_id))
    ).scalar_one_or_none()
    if row is None:  # never opened: the defaults of the contract
        return ReadingState(last_page=1, zoom=1.0, zoom_mode="fit_width", updated_at=None)
    return ReadingState.model_validate(row)


async def save_reading_state(
    db: AsyncSession, document_id: UUID, body: ReadingStateInput
) -> ReadingState:
    await _check_page(db, document_id, body.last_page, "last_page")
    values: dict[str, Any] = {
        "last_page": body.last_page,
        "zoom": body.zoom,
        "zoom_mode": body.zoom_mode,
    }
    statement = (
        insert(ReadingRow)
        .values(document_id=document_id, user_id=func.app_user_id(), **values)
        .on_conflict_do_update(
            index_elements=[ReadingRow.document_id], set_={**values, "updated_at": func.now()}
        )
    )
    await db.execute(statement)
    return await get_reading_state(db, document_id)
