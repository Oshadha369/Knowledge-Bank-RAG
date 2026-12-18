"""Profile, usage, the data export, and deleting everything."""

import logging
from datetime import UTC, datetime

from sqlalchemy import delete, select, text, true
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from kb_api.account.schemas import ChatWithMessages, DataExport, Profile, ProfileUpdate
from kb_api.account.supabase_admin import AuthAdmin, AuthAdminUnavailable
from kb_api.annotations.schemas import Bookmark, Highlight, Note
from kb_api.auth.tokens import Principal
from kb_api.chat import chats
from kb_api.chat.asking import count_today
from kb_api.chat.schemas import Chat
from kb_api.config import Settings
from kb_api.db.engine import user_session
from kb_api.db.models import Bookmark as BookmarkRow
from kb_api.db.models import Chat as ChatRow
from kb_api.db.models import Highlight as HighlightRow
from kb_api.db.models import Note as NoteRow
from kb_api.db.models import Profile as ProfileRow
from kb_api.errors import ApiError
from kb_api.library import documents, shelves
from kb_api.library.cleanup import remove_documents
from kb_api.library.schemas import Document, Shelf
from kb_api.storage import ObjectStore

log = logging.getLogger("kb_api.account")

LOGIN_NOT_CLOSED = ApiError(
    503,
    "account_deletion_incomplete",
    "We deleted your books and notes, but could not close your sign-in. Please try again.",
)
PAGE = 100


async def get_profile(db: AsyncSession, who: Principal, settings: Settings) -> Profile:
    row = (await db.execute(select(ProfileRow).where(ProfileRow.id == who.user_id))).scalar_one()
    return Profile(
        id=row.id,
        email=who.email,
        display_name=row.display_name,
        storage_used_bytes=row.storage_used_bytes,
        storage_limit_bytes=settings.storage_quota_bytes,
        max_file_size_bytes=settings.max_file_bytes,
        questions_today=await count_today(db),
        questions_daily_limit=settings.daily_question_limit,
        created_at=row.created_at,
    )


async def update_profile(
    db: AsyncSession, who: Principal, settings: Settings, body: ProfileUpdate
) -> Profile:
    row = (await db.execute(select(ProfileRow).where(ProfileRow.id == who.user_id))).scalar_one()
    row.display_name = body.display_name
    await db.flush()
    return await get_profile(db, who, settings)


async def export_data(db: AsyncSession, who: Principal, settings: Settings) -> DataExport:
    """Everything the person stored, in one answer (NFR-004). Read in pages so no single query is
    huge; the answer itself is as big as the library's notes and chats."""
    all_shelves: list[Shelf] = []
    cursor: str | None = None
    while True:
        page = await shelves.list_page(db, PAGE, cursor)
        all_shelves += page.items
        cursor = page.next_cursor
        if cursor is None:
            break
    all_documents: list[Document] = []
    while True:
        doc_page = await documents.search(db, None, None, None, PAGE, cursor)
        all_documents += doc_page.items
        cursor = doc_page.next_cursor
        if cursor is None:
            break
    highlights = (
        await db.execute(
            select(HighlightRow).order_by(
                HighlightRow.document_id, HighlightRow.page, HighlightRow.created_at
            )
        )
    ).scalars()
    bookmarks = (
        await db.execute(select(BookmarkRow).order_by(BookmarkRow.document_id, BookmarkRow.page))
    ).scalars()
    notes = (await db.execute(select(NoteRow).order_by(NoteRow.created_at, NoteRow.id))).scalars()
    conversations: list[ChatWithMessages] = []
    for chat in (
        await db.execute(select(ChatRow).order_by(ChatRow.created_at, ChatRow.id))
    ).scalars():
        conversation = ChatWithMessages(chat=Chat.model_validate(chat), messages=[])
        message_cursor: str | None = None
        while True:
            message_page = await chats.messages_page(db, chat.id, PAGE, message_cursor)
            conversation.messages += message_page.items
            message_cursor = message_page.next_cursor
            if message_cursor is None:
                break
        conversations.append(conversation)
    return DataExport(
        exported_at=datetime.now(UTC),
        profile=await get_profile(db, who, settings),
        shelves=all_shelves,
        documents=all_documents,
        highlights=[Highlight.model_validate(r) for r in highlights],
        bookmarks=[Bookmark.model_validate(r) for r in bookmarks],
        notes=[Note.model_validate(r) for r in notes],
        chats=conversations,
    )


async def delete_account(
    factory: async_sessionmaker[AsyncSession],
    who: Principal,
    store: ObjectStore,
    admin: AuthAdmin,
) -> None:
    """Deletes the person's files, then every row (the profile's deletion takes the rest with
    it), then their login if a Supabase admin key is set. Files go first, as for any book: a
    failure leaves everything in place and trying again finishes."""
    async with user_session(factory, who.user_id) as db:
        # No `ensure_profile` here: trying again after a failure must not be refused as "deleted".
        await remove_documents(db, store, true())
        # With the profile locked no book can be added any more (a new row needs the profile), so
        # one more look finds whatever arrived while the files were being deleted.
        await db.execute(
            select(ProfileRow.id).where(ProfileRow.id == who.user_id).with_for_update()
        )
        await remove_documents(db, store, true())
        await db.execute(delete(ProfileRow).where(ProfileRow.id == who.user_id))
        await db.execute(
            text(
                "INSERT INTO deleted_accounts (user_id) VALUES (:id) "
                "ON CONFLICT (user_id) DO UPDATE SET deleted_at = now()"
            ),
            {"id": who.user_id},
        )
    try:
        await admin.delete_user(who.user_id)
    except AuthAdminUnavailable:
        raise LOGIN_NOT_CLOSED from None
    log.info("an account was deleted")
