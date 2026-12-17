"""The database work around a question, in short transactions of its own.

A question takes three, never one long one: `begin_question` checks and saves the question,
retrieval reads the books, and `save_answer` keeps what was written. Nothing is held open while
the model writes, so a slow model cannot use up the connections.
"""

import logging
from dataclasses import dataclass
from datetime import UTC, datetime
from uuid import UUID, uuid4

from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from kb_api.auth.tokens import Principal
from kb_api.chat import chats
from kb_api.chat.schemas import MessageCreate
from kb_api.db.engine import user_session
from kb_api.db.models import Chat as ChatRow
from kb_api.db.models import Document as DocumentRow
from kb_api.db.models import Message as MessageRow
from kb_api.db.models import MessageMention, Profile, UsageEvent
from kb_api.db.models import Shelf as ShelfRow
from kb_api.db.profiles import ensure_profile
from kb_api.errors import ApiError
from kb_api.rag.types import Citation

log = logging.getLogger("kb_api.chat")

QUOTA_EXCEEDED = ApiError(
    403, "quota_exceeded", "You've reached today's question limit. It resets tomorrow."
)
DOCUMENT_NOT_FOUND = ApiError(
    404, "document_not_found", "One of the books you mentioned could not be found."
)
SHELF_NOT_FOUND = ApiError(404, "shelf_not_found", "We could not find that shelf.")
NOT_REGENERABLE = ApiError(
    409, "message_not_regenerable", "Only the last answer in a chat can be written again."
)
HISTORY_QUESTIONS = 6  # earlier questions shown to the model to understand a follow-up
HISTORY_CHARS = 1000  # of each


@dataclass(frozen=True)
class Question:
    """Everything the stream needs once the question is saved."""

    user_id: UUID
    chat_id: UUID
    text: str
    history: list[str]
    mentioned: tuple[UUID, ...]
    shelf_id: UUID | None
    user_message_id: UUID
    assistant_id: UUID
    usage_id: UUID


async def count_today(db: AsyncSession) -> int:
    midnight = datetime.now(UTC).replace(hour=0, minute=0, second=0, microsecond=0)
    return int(
        (
            await db.execute(
                select(func.count())
                .select_from(UsageEvent)
                .where(UsageEvent.kind == "chat", UsageEvent.created_at >= midnight)
            )
        ).scalar_one()
    )


async def _spend_a_question(db: AsyncSession, user_id: UUID, limit: int) -> UUID:
    """Counts one question against today's limit. The profile row is locked first, so two
    questions asked at the same moment cannot both slip under the limit."""
    await db.execute(select(Profile.id).where(Profile.id == user_id).with_for_update())
    if await count_today(db) >= limit:
        raise QUOTA_EXCEEDED
    event = UsageEvent(user_id=user_id, kind="chat")
    db.add(event)
    await db.flush()
    return event.id


async def _history(db: AsyncSession, chat_id: UUID) -> list[str]:
    rows = (
        await db.execute(
            select(MessageRow.content)
            .where(MessageRow.chat_id == chat_id, MessageRow.role == "user")
            .order_by(MessageRow.created_at.desc(), MessageRow.id.desc())
            .limit(HISTORY_QUESTIONS)
        )
    ).scalars()
    return [text[:HISTORY_CHARS] for text in reversed(list(rows))]


async def _check_documents(db: AsyncSession, ids: tuple[UUID, ...]) -> None:
    """A mentioned book must be one of the person's own. Dropping an unknown one would quietly
    widen the search to the whole library, so it is refused instead."""
    if not ids:
        return
    found = set((await db.execute(select(DocumentRow.id).where(DocumentRow.id.in_(ids)))).scalars())
    if found != set(ids):
        raise DOCUMENT_NOT_FOUND


async def begin_question(
    factory: async_sessionmaker[AsyncSession],
    who: Principal,
    chat_id: UUID,
    body: MessageCreate,
    *,
    daily_limit: int,
) -> Question:
    mentioned = tuple(dict.fromkeys(body.mentioned_document_ids))  # no repeats, same order
    async with user_session(factory, who.user_id) as db:
        await ensure_profile(db, who)
        chat = await chats.get_row(db, chat_id, lock=True)
        await _check_documents(db, mentioned)
        if body.shelf_id is not None:
            found = (
                await db.execute(select(ShelfRow.id).where(ShelfRow.id == body.shelf_id))
            ).scalar_one_or_none()
            if found is None:
                raise SHELF_NOT_FOUND
        usage_id = await _spend_a_question(db, who.user_id, daily_limit)
        history = await _history(db, chat_id)
        first = not history  # no earlier question: this one names the chat
        message = MessageRow(chat_id=chat_id, role="user", content=body.content, incomplete=False)
        db.add(message)
        await db.flush()
        db.add_all(MessageMention(message_id=message.id, document_id=d) for d in mentioned)
        if first and chat.title == chats.DEFAULT_TITLE:
            chat.title = chats.title_from(body.content)
        chat.updated_at = func.now()
        return Question(
            user_id=who.user_id,
            chat_id=chat_id,
            text=body.content,
            history=history,
            mentioned=mentioned,
            shelf_id=body.shelf_id,
            user_message_id=message.id,
            assistant_id=uuid4(),
            usage_id=usage_id,
        )


async def begin_regeneration(
    factory: async_sessionmaker[AsyncSession],
    who: Principal,
    chat_id: UUID,
    message_id: UUID,
    *,
    daily_limit: int,
) -> Question:
    """Deletes the last answer and gets its question ready to be answered again. Only the last
    message of a chat can be replaced, and only if it is an answer."""
    async with user_session(factory, who.user_id) as db:
        await ensure_profile(db, who)
        await chats.get_row(db, chat_id, lock=True)
        last_two = list(
            (
                await db.execute(
                    select(MessageRow)
                    .where(MessageRow.chat_id == chat_id)
                    .order_by(MessageRow.created_at.desc(), MessageRow.id.desc())
                    .limit(2)
                )
            ).scalars()
        )
        known = (
            await db.execute(
                select(MessageRow.id).where(
                    MessageRow.chat_id == chat_id, MessageRow.id == message_id
                )
            )
        ).scalar_one_or_none()
        if known is None:
            raise chats.MESSAGE_NOT_FOUND
        if (
            len(last_two) < 2
            or last_two[0].id != message_id
            or last_two[0].role != "assistant"
            or last_two[1].role != "user"
        ):
            raise NOT_REGENERABLE
        asked = last_two[1]
        usage_id = await _spend_a_question(db, who.user_id, daily_limit)
        mentioned = tuple(
            (
                await db.execute(
                    select(MessageMention.document_id)
                    .where(MessageMention.message_id == asked.id)
                    .order_by(MessageMention.document_id)
                )
            ).scalars()
        )
        earlier = list(
            (
                await db.execute(
                    select(MessageRow.content)
                    .where(
                        MessageRow.chat_id == chat_id,
                        MessageRow.role == "user",
                        MessageRow.id != asked.id,
                        MessageRow.created_at <= asked.created_at,
                    )
                    .order_by(MessageRow.created_at.desc(), MessageRow.id.desc())
                    .limit(HISTORY_QUESTIONS)
                )
            ).scalars()
        )
        await db.execute(delete(MessageRow).where(MessageRow.id == message_id))
        return Question(
            user_id=who.user_id,
            chat_id=chat_id,
            text=asked.content,
            history=[text[:HISTORY_CHARS] for text in reversed(earlier)],
            mentioned=mentioned,
            shelf_id=None,  # the question's shelf is not kept; mentions or the whole library
            user_message_id=asked.id,
            assistant_id=uuid4(),
            usage_id=usage_id,
        )


async def save_answer(
    factory: async_sessionmaker[AsyncSession],
    question: Question,
    *,
    content: str,
    citations: list[Citation],
    incomplete: bool,
    tokens_in: int,
    tokens_out: int,
) -> None:
    """Keeps the answer, however it ended. The chat may have been deleted while it was written:
    then there is nothing to keep it in."""
    async with user_session(factory, question.user_id) as db:
        exists = (
            await db.execute(select(ChatRow.id).where(ChatRow.id == question.chat_id))
        ).scalar_one_or_none()
        await db.execute(
            update(UsageEvent)
            .where(UsageEvent.id == question.usage_id)
            .values(tokens_in=tokens_in, tokens_out=tokens_out)
        )
        if exists is None:
            return
        db.add(
            MessageRow(
                id=question.assistant_id,
                chat_id=question.chat_id,
                role="assistant",
                content=content,
                citations=[
                    {
                        "index": c.index,
                        "document_id": str(c.document_id),
                        "document_name": c.document_name,
                        "page": c.page,
                        "quote": c.quote,
                    }
                    for c in citations
                ],
                incomplete=incomplete,
                tokens_in=tokens_in,
                tokens_out=tokens_out,
            )
        )
        await db.execute(
            update(ChatRow).where(ChatRow.id == question.chat_id).values(updated_at=func.now())
        )
