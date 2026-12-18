"""The tables. The migration in migrations/versions is written by hand; a test checks they agree.

Row-level security, grants and the `app_user_id()` function live only in the migration: they are
not part of the table shapes.
"""

import uuid
from datetime import datetime
from typing import Any

from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    Computed,
    DateTime,
    Enum,
    Float,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    SmallInteger,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, TSVECTOR, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

EMBEDDING_DIMENSIONS = 768
DOCUMENT_STATUSES = ("uploading", "processing", "ready", "failed")
JOB_STATUSES = ("queued", "running", "succeeded", "failed")
MESSAGE_ROLES = ("user", "assistant")
ZOOM_MODES = ("fit_width", "custom")
USAGE_KINDS = ("chat", "embed", "upload")

document_status = Enum(*DOCUMENT_STATUSES, name="document_status", create_type=False)
job_status = Enum(*JOB_STATUSES, name="job_status", create_type=False)
message_role = Enum(*MESSAGE_ROLES, name="message_role", create_type=False)
zoom_mode = Enum(*ZOOM_MODES, name="zoom_mode", create_type=False)
usage_kind = Enum(*USAGE_KINDS, name="usage_kind", create_type=False)


def _id() -> Mapped[uuid.UUID]:
    return mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )


def _owner() -> Mapped[uuid.UUID]:
    return mapped_column(UUID(as_uuid=True), ForeignKey("profiles.id", ondelete="CASCADE"))


def _created() -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), server_default=func.now())


def _updated() -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), server_default=func.now())


class Base(DeclarativeBase):
    pass


class Profile(Base):
    """One per person. The id is the id the sign-in service gives them."""

    __tablename__ = "profiles"
    __table_args__ = (
        CheckConstraint("storage_used_bytes >= 0", name="profiles_storage_not_negative"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    display_name: Mapped[str | None] = mapped_column(Text)
    storage_used_bytes: Mapped[int] = mapped_column(BigInteger, server_default=text("0"))
    created_at: Mapped[datetime] = _created()


class Shelf(Base):
    __tablename__ = "shelves"
    __table_args__ = (
        UniqueConstraint("id", "user_id", name="shelves_id_user_key"),
        CheckConstraint("char_length(name) BETWEEN 1 AND 80", name="shelves_name_length"),
        CheckConstraint("position >= 0", name="shelves_position_not_negative"),
        # One name per person, ignoring capitals: "Biology" and "biology" clash.
        Index("shelves_user_name_key", "user_id", func.lower(text("name")), unique=True),
        Index("shelves_user_position_idx", "user_id", "position"),
    )

    id: Mapped[uuid.UUID] = _id()
    user_id: Mapped[uuid.UUID] = _owner()
    name: Mapped[str] = mapped_column(Text)
    # Palette and icon keys. The contract lists the allowed ones; the API enforces them.
    color: Mapped[str] = mapped_column(Text)
    icon: Mapped[str] = mapped_column(Text)
    position: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class Document(Base):
    __tablename__ = "documents"
    __table_args__ = (
        UniqueConstraint("id", "user_id", name="documents_id_user_key"),
        # A book can only sit on a shelf of the same person.
        ForeignKeyConstraint(
            ["shelf_id", "user_id"],
            ["shelves.id", "shelves.user_id"],
            ondelete="CASCADE",
            name="documents_shelf_owner_fkey",
        ),
        CheckConstraint("char_length(name) BETWEEN 1 AND 200", name="documents_name_length"),
        CheckConstraint("size_bytes > 0", name="documents_size_positive"),
        CheckConstraint("page_count IS NULL OR page_count > 0", name="documents_pages_positive"),
        Index("documents_shelf_idx", "shelf_id", text("created_at DESC")),
        Index("documents_user_created_idx", "user_id", text("created_at DESC")),
    )

    id: Mapped[uuid.UUID] = _id()
    user_id: Mapped[uuid.UUID] = _owner()
    shelf_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    name: Mapped[str] = mapped_column(Text)
    original_filename: Mapped[str] = mapped_column(Text)
    mime_type: Mapped[str] = mapped_column(Text)
    size_bytes: Mapped[int] = mapped_column(BigInteger)
    storage_key: Mapped[str] = mapped_column(Text)
    # The PDF the viewer shows, when the original is not a PDF.
    pdf_storage_key: Mapped[str | None] = mapped_column(Text)
    page_count: Mapped[int | None] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(document_status, server_default="uploading")
    # Safe to show to the person.
    error_message: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class IngestionJob(Base):
    """The work of reading one book. No owner column: it belongs to whoever owns the document."""

    __tablename__ = "ingestion_jobs"
    __table_args__ = (
        CheckConstraint("attempts BETWEEN 0 AND 3", name="jobs_attempts_range"),
        Index("jobs_document_idx", "document_id"),
    )

    id: Mapped[uuid.UUID] = _id()
    document_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("documents.id", ondelete="CASCADE")
    )
    status: Mapped[str] = mapped_column(job_status, server_default="queued")
    attempts: Mapped[int] = mapped_column(SmallInteger, server_default=text("0"))
    # Internal detail. Never shown to the person.
    error: Mapped[str | None] = mapped_column(Text)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class DocumentChunk(Base):
    __tablename__ = "document_chunks"
    __table_args__ = (
        ForeignKeyConstraint(
            ["document_id", "user_id"],
            ["documents.id", "documents.user_id"],
            ondelete="CASCADE",
            name="chunks_document_owner_fkey",
        ),
        UniqueConstraint("document_id", "chunk_index", name="chunks_document_order_key"),
        CheckConstraint("page_start >= 1 AND page_end >= page_start", name="chunks_pages_valid"),
        CheckConstraint(
            "(embedding IS NULL) = (embedding_model IS NULL)", name="chunks_embedding_pair"
        ),
        Index("chunks_user_idx", "user_id"),
        Index(
            "chunks_embedding_hnsw",
            "embedding",
            postgresql_using="hnsw",
            postgresql_ops={"embedding": "vector_cosine_ops"},
        ),
        Index("chunks_tsv_gin", "tsv", postgresql_using="gin"),
    )

    id: Mapped[uuid.UUID] = _id()
    # Repeated from the document, so every search can be limited to one person without a join.
    user_id: Mapped[uuid.UUID] = _owner()
    document_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    chunk_index: Mapped[int] = mapped_column(Integer)
    content: Mapped[str] = mapped_column(Text)
    page_start: Mapped[int] = mapped_column(Integer)
    page_end: Mapped[int] = mapped_column(Integer)
    section_title: Mapped[str | None] = mapped_column(Text)
    # Empty until the meaning vector is made (BE-6); the vector and its model come together.
    embedding: Mapped[Any | None] = mapped_column(Vector(EMBEDDING_DIMENSIONS))
    # Name and version of the model, so a book can be read again with a newer one.
    embedding_model: Mapped[str | None] = mapped_column(Text)
    tsv: Mapped[Any] = mapped_column(
        TSVECTOR, Computed("to_tsvector('english', content)", persisted=True)
    )


class Highlight(Base):
    __tablename__ = "highlights"
    __table_args__ = (
        ForeignKeyConstraint(
            ["document_id", "user_id"],
            ["documents.id", "documents.user_id"],
            ondelete="CASCADE",
            name="highlights_document_owner_fkey",
        ),
        CheckConstraint("page >= 1", name="highlights_page_positive"),
        CheckConstraint(
            "jsonb_typeof(rects) = 'array' AND jsonb_array_length(rects) >= 1",
            name="highlights_rects_not_empty",
        ),
        Index("highlights_document_page_idx", "document_id", "page"),
    )

    id: Mapped[uuid.UUID] = _id()
    user_id: Mapped[uuid.UUID] = _owner()
    document_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    page: Mapped[int] = mapped_column(Integer)
    # [{x, y, w, h}], each from 0 to 1 of the page size.
    rects: Mapped[list[dict[str, float]]] = mapped_column(JSONB)
    color: Mapped[str] = mapped_column(Text)
    text_excerpt: Mapped[str | None] = mapped_column(Text)
    note: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class Bookmark(Base):
    __tablename__ = "bookmarks"
    __table_args__ = (
        ForeignKeyConstraint(
            ["document_id", "user_id"],
            ["documents.id", "documents.user_id"],
            ondelete="CASCADE",
            name="bookmarks_document_owner_fkey",
        ),
        UniqueConstraint("document_id", "page", name="bookmarks_document_page_key"),
        CheckConstraint("page >= 1", name="bookmarks_page_positive"),
    )

    id: Mapped[uuid.UUID] = _id()
    user_id: Mapped[uuid.UUID] = _owner()
    document_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    page: Mapped[int] = mapped_column(Integer)
    label: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = _created()


class Note(Base):
    __tablename__ = "notes"
    __table_args__ = (
        # With no document the check is skipped, which is right for a note on the whole library.
        ForeignKeyConstraint(
            ["document_id", "user_id"],
            ["documents.id", "documents.user_id"],
            ondelete="CASCADE",
            name="notes_document_owner_fkey",
        ),
        CheckConstraint("char_length(content) BETWEEN 1 AND 20000", name="notes_content_length"),
        Index("notes_user_created_idx", "user_id", text("created_at DESC")),
        Index("notes_document_idx", "document_id"),
    )

    id: Mapped[uuid.UUID] = _id()
    user_id: Mapped[uuid.UUID] = _owner()
    document_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    title: Mapped[str | None] = mapped_column(Text)
    content: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class ReadingState(Base):
    """Where a person stopped reading a book, and how far they had zoomed."""

    __tablename__ = "reading_states"
    __table_args__ = (
        ForeignKeyConstraint(
            ["document_id", "user_id"],
            ["documents.id", "documents.user_id"],
            ondelete="CASCADE",
            name="reading_states_document_owner_fkey",
        ),
        CheckConstraint("last_page >= 1", name="reading_states_page_positive"),
        CheckConstraint("zoom BETWEEN 0.25 AND 5", name="reading_states_zoom_range"),
    )

    document_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    user_id: Mapped[uuid.UUID] = _owner()
    last_page: Mapped[int] = mapped_column(Integer)
    zoom: Mapped[float] = mapped_column(Float)
    zoom_mode: Mapped[str] = mapped_column(zoom_mode)
    updated_at: Mapped[datetime] = _updated()


class Chat(Base):
    __tablename__ = "chats"
    __table_args__ = (
        CheckConstraint("char_length(title) BETWEEN 1 AND 120", name="chats_title_length"),
        Index("chats_user_updated_idx", "user_id", text("updated_at DESC")),
    )

    id: Mapped[uuid.UUID] = _id()
    user_id: Mapped[uuid.UUID] = _owner()
    title: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class Message(Base):
    """No owner column: it belongs to whoever owns the chat."""

    __tablename__ = "messages"
    __table_args__ = (
        CheckConstraint(
            "citations IS NULL OR jsonb_typeof(citations) = 'array'",
            name="messages_citations_array",
        ),
        Index("messages_chat_idx", "chat_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = _id()
    chat_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("chats.id", ondelete="CASCADE")
    )
    role: Mapped[str] = mapped_column(message_role)
    content: Mapped[str] = mapped_column(Text)
    # [{index, document_id, page, quote, chunk_id}]. Not linked to the document, so a book that is
    # deleted leaves the answer readable; the API clears the quote when it deletes the book (D-23).
    citations: Mapped[list[dict[str, Any]] | None] = mapped_column(JSONB)
    # An answer that stopped early, or failed, is kept so it can be written again (D-39).
    incomplete: Mapped[bool] = mapped_column(server_default=text("false"))
    tokens_in: Mapped[int | None] = mapped_column(Integer)
    tokens_out: Mapped[int | None] = mapped_column(Integer)
    created_at: Mapped[datetime] = _created()


class MessageMention(Base):
    __tablename__ = "message_mentions"

    message_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("messages.id", ondelete="CASCADE"), primary_key=True
    )
    document_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("documents.id", ondelete="CASCADE"), primary_key=True
    )


class UsageEvent(Base):
    __tablename__ = "usage_events"
    __table_args__ = (Index("usage_user_day_idx", "user_id", "created_at"),)

    id: Mapped[uuid.UUID] = _id()
    user_id: Mapped[uuid.UUID] = _owner()
    kind: Mapped[str] = mapped_column(usage_kind)
    tokens_in: Mapped[int | None] = mapped_column(Integer)
    tokens_out: Mapped[int | None] = mapped_column(Integer)
    created_at: Mapped[datetime] = _created()


class DeletedAccount(Base):
    """Remembered for an hour after an account is deleted, so a token that is still valid cannot
    bring a new, empty profile back to life (no foreign key: the profile is gone)."""

    __tablename__ = "deleted_accounts"

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    deleted_at: Mapped[datetime] = _created()
