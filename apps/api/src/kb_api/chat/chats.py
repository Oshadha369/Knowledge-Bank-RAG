"""Chats and their messages: the list, rename, delete, and reading a conversation back.

The database shows only the signed-in person's rows (row-level security), so a chat that belongs
to someone else is simply "not found".
"""

from datetime import datetime
from uuid import UUID

from sqlalchemy import delete, func, select, tuple_
from sqlalchemy.ext.asyncio import AsyncSession

from kb_api.chat.schemas import (
    Chat,
    ChatCreate,
    ChatPage,
    ChatUpdate,
    Citation,
    Message,
    MessagePage,
)
from kb_api.db.models import Chat as ChatRow
from kb_api.db.models import Document as DocumentRow
from kb_api.db.models import Message as MessageRow
from kb_api.db.models import MessageMention
from kb_api.errors import ApiError
from kb_api.library import cursors

NOT_FOUND = ApiError(404, "chat_not_found", "We could not find that chat.")
MESSAGE_NOT_FOUND = ApiError(404, "message_not_found", "We could not find that message.")
DEFAULT_TITLE = "New chat"
TITLE_LENGTH = 120


def title_from(question: str) -> str:
    """The first question, on one line, cut to fit (the title can be renamed later)."""
    one_line = " ".join(question.split())
    if len(one_line) <= TITLE_LENGTH:
        return one_line or DEFAULT_TITLE
    return one_line[: TITLE_LENGTH - 1].rstrip() + "…"


async def get_row(db: AsyncSession, chat_id: UUID, *, lock: bool = False) -> ChatRow:
    query = select(ChatRow).where(ChatRow.id == chat_id)
    if lock:
        query = query.with_for_update()
    row = (await db.execute(query)).scalar_one_or_none()
    if row is None:
        raise NOT_FOUND
    return row


async def list_page(db: AsyncSession, limit: int, cursor: str | None) -> ChatPage:
    after = cursors.decode(cursor, (str, str))
    query = select(ChatRow)
    if after is not None:
        try:
            stamp, last_id = datetime.fromisoformat(str(after[0])), UUID(str(after[1]))
        except ValueError:
            raise cursors.BAD from None
        query = query.where(tuple_(ChatRow.updated_at, ChatRow.id) < tuple_(stamp, last_id))
    rows = list(
        (
            await db.execute(
                query.order_by(ChatRow.updated_at.desc(), ChatRow.id.desc()).limit(limit + 1)
            )
        ).scalars()
    )
    last = rows[limit - 1] if len(rows) > limit else None
    return ChatPage(
        items=[Chat.model_validate(row) for row in rows[:limit]],
        next_cursor=cursors.encode([last.updated_at.isoformat(), str(last.id)]) if last else None,
    )


async def create(db: AsyncSession, body: ChatCreate) -> Chat:
    row = ChatRow(user_id=func.app_user_id(), title=body.title or DEFAULT_TITLE)
    db.add(row)
    await db.flush()
    await db.refresh(row)
    return Chat.model_validate(row)


async def rename(db: AsyncSession, chat_id: UUID, body: ChatUpdate) -> Chat:
    row = await get_row(db, chat_id)
    row.title = body.title
    await db.flush()
    await db.refresh(row)
    return Chat.model_validate(row)


async def delete_chat(db: AsyncSession, chat_id: UUID) -> None:
    await get_row(db, chat_id)
    await db.execute(delete(ChatRow).where(ChatRow.id == chat_id))  # messages go with it


def _citation(stored: dict[str, object], names: dict[UUID, str]) -> Citation:
    document_id = UUID(str(stored["document_id"]))
    available = document_id in names
    quote = stored.get("quote")
    return Citation(
        index=int(str(stored["index"])),
        document_id=document_id,
        # The name the book has now; the one it had when it was cited if it is gone.
        document_name=names.get(document_id) or str(stored.get("document_name", "")),
        document_available=available,
        page=int(str(stored["page"])),
        quote=str(quote) if available and quote else None,
    )


async def messages_page(
    db: AsyncSession, chat_id: UUID, limit: int, cursor: str | None
) -> MessagePage:
    """Oldest first, so a reload shows the conversation as it happened."""
    await get_row(db, chat_id)
    after = cursors.decode(cursor, (str, str))
    query = select(MessageRow).where(MessageRow.chat_id == chat_id)
    if after is not None:
        try:
            stamp, last_id = datetime.fromisoformat(str(after[0])), UUID(str(after[1]))
        except ValueError:
            raise cursors.BAD from None
        query = query.where(tuple_(MessageRow.created_at, MessageRow.id) > tuple_(stamp, last_id))
    rows = list(
        (
            await db.execute(query.order_by(MessageRow.created_at, MessageRow.id).limit(limit + 1))
        ).scalars()
    )
    shown = rows[:limit]
    ids = [row.id for row in shown]
    mentions: dict[UUID, list[UUID]] = {}
    if ids:
        for message_id, document_id in (
            await db.execute(
                select(MessageMention.message_id, MessageMention.document_id)
                .where(MessageMention.message_id.in_(ids))
                .order_by(MessageMention.document_id)
            )
        ).all():
            mentions.setdefault(message_id, []).append(document_id)
    cited = {UUID(str(item["document_id"])) for row in shown for item in (row.citations or [])}
    names: dict[UUID, str] = {}
    if cited:
        found = await db.execute(
            select(DocumentRow.id, DocumentRow.name).where(DocumentRow.id.in_(cited))
        )
        names = {document_id: name for document_id, name in found}
    items = [
        Message(
            id=row.id,
            chat_id=row.chat_id,
            role=row.role,
            content=row.content,
            citations=[_citation(item, names) for item in (row.citations or [])],
            mentioned_document_ids=mentions.get(row.id, []),
            incomplete=row.incomplete,
            created_at=row.created_at,
        )
        for row in shown
    ]
    last = rows[limit - 1] if len(rows) > limit else None
    return MessagePage(
        items=items,
        next_cursor=cursors.encode([last.created_at.isoformat(), str(last.id)]) if last else None,
    )
