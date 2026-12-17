"""Shelf rules and queries. The database shows only the signed-in person's rows (row-level
security), so a shelf that belongs to someone else is simply "not found"."""

from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import delete, func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from kb_api.db.models import Document as DocumentRow
from kb_api.db.models import Shelf as ShelfRow
from kb_api.errors import ApiError
from kb_api.library import cursors
from kb_api.library.cleanup import remove_documents
from kb_api.library.schemas import SHELF_COLORS, Shelf, ShelfCreate, ShelfPage, ShelfUpdate
from kb_api.storage import ObjectStore

NOT_FOUND = ApiError(404, "shelf_not_found", "We could not find that shelf.")
NAME_TAKEN = ApiError(409, "shelf_name_taken", "You already have a shelf with that name.")


def _count() -> object:
    return (
        select(func.count())
        .where(DocumentRow.shelf_id == ShelfRow.id)
        .correlate(ShelfRow)
        .scalar_subquery()
    )


def _shelf(row: ShelfRow, documents: int) -> Shelf:
    return Shelf.model_validate(
        {
            "id": row.id,
            "name": row.name,
            "color": row.color,
            "icon": row.icon,
            "position": row.position,
            "document_count": documents,
            "created_at": row.created_at,
            "updated_at": row.updated_at,
        }
    )


async def _with_count(db: AsyncSession, shelf_id: UUID) -> Shelf:
    row = (
        await db.execute(
            select(ShelfRow, _count().label("documents")).where(ShelfRow.id == shelf_id)  # type: ignore[attr-defined]
        )
    ).one_or_none()
    if row is None:
        raise NOT_FOUND
    return _shelf(row[0], int(row[1]))


async def get(db: AsyncSession, shelf_id: UUID, *, lock: bool = False) -> ShelfRow:
    """The shelf, or a 404 (also when it belongs to someone else)."""
    query = select(ShelfRow).where(ShelfRow.id == shelf_id)
    if lock:
        # Held until the end of the request, so a book cannot be put on the shelf while it is
        # being emptied: the insert waits, then fails because the shelf is gone.
        query = query.with_for_update()
    row = (await db.execute(query)).scalar_one_or_none()
    if row is None:
        raise NOT_FOUND
    return row


async def list_page(db: AsyncSession, limit: int, cursor: str | None) -> ShelfPage:
    after = cursors.decode(cursor, (int, str))
    query = select(ShelfRow, _count().label("documents"))  # type: ignore[attr-defined]
    if after is not None:
        try:
            position, last_id = int(after[0]), UUID(str(after[1]))
        except ValueError:
            raise cursors.BAD from None
        if not 0 <= position < 2**31:
            raise cursors.BAD
        query = query.where(
            (ShelfRow.position > position)
            | ((ShelfRow.position == position) & (ShelfRow.id > last_id))
        )
    rows = (await db.execute(query.order_by(ShelfRow.position, ShelfRow.id).limit(limit + 1))).all()
    items = [_shelf(row[0], int(row[1])) for row in rows[:limit]]
    more = len(rows) > limit
    last = items[-1] if more and items else None
    return ShelfPage(
        items=items,
        next_cursor=cursors.encode([last.position, str(last.id)]) if last else None,
    )


async def create(db: AsyncSession, body: ShelfCreate) -> Shelf:
    existing = int((await db.execute(select(func.count()).select_from(ShelfRow))).scalar_one())
    row = ShelfRow(
        user_id=func.app_user_id(),
        name=body.name,
        # A new shelf takes the next colour in turn, so a library is not all one colour.
        color=body.color or SHELF_COLORS[existing % len(SHELF_COLORS)],
        icon=body.icon or "book",
        position=existing,
    )
    db.add(row)
    await _flush_unique(db)
    return await _with_count(db, row.id)


async def update_shelf(db: AsyncSession, shelf_id: UUID, body: ShelfUpdate) -> Shelf:
    row = await get(db, shelf_id)
    if body.name is not None:
        row.name = body.name
    if body.color is not None:
        row.color = body.color
    if body.icon is not None:
        row.icon = body.icon
    row.updated_at = func.now()
    await _flush_unique(db)
    if body.position is not None:
        order = list(
            (
                await db.execute(select(ShelfRow.id).order_by(ShelfRow.position, ShelfRow.id))
            ).scalars()
        )
        order.remove(row.id)
        order.insert(min(body.position, len(order)), row.id)
        await _number(db, order)
    await db.refresh(row)
    return await _with_count(db, shelf_id)


async def delete_shelf(db: AsyncSession, store: ObjectStore, shelf_id: UUID) -> None:
    """Deletes the shelf, its books, their files, and gives the storage back."""
    await get(db, shelf_id, lock=True)
    await remove_documents(db, store, DocumentRow.shelf_id == shelf_id)
    await db.execute(delete(ShelfRow).where(ShelfRow.id == shelf_id))
    remaining = list(
        (await db.execute(select(ShelfRow.id).order_by(ShelfRow.position, ShelfRow.id))).scalars()
    )
    await _number(db, remaining)


async def _number(db: AsyncSession, order: Sequence[UUID]) -> None:
    """Gives the shelves positions 0, 1, 2... in this order."""
    if not order:
        return
    await db.execute(
        text(
            "UPDATE shelves s SET position = u.pos FROM "
            "unnest(CAST(:ids AS uuid[]), CAST(:positions AS int[])) AS u(id, pos) "
            "WHERE s.id = u.id AND s.position <> u.pos"
        ),
        {"ids": list(order), "positions": list(range(len(order)))},
    )


async def _flush_unique(db: AsyncSession) -> None:
    try:
        async with db.begin_nested():
            await db.flush()
    except IntegrityError as problem:
        if "shelves_user_name_key" in str(problem.orig):
            raise NAME_TAKEN from None
        raise
