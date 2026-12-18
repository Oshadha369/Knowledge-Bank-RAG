"""The shapes of account requests and answers, as written in contracts/openapi.yaml."""

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, StringConstraints, field_validator

from kb_api.annotations.schemas import Bookmark, Highlight, Note
from kb_api.chat.schemas import Chat, Message
from kb_api.library.schemas import Document, Shelf


class Profile(BaseModel):
    id: UUID
    email: str
    display_name: str | None
    storage_used_bytes: int
    storage_limit_bytes: int
    max_file_size_bytes: int
    questions_today: int
    questions_daily_limit: int
    created_at: datetime


class ProfileUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    display_name: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)
    ]

    @field_validator("display_name")
    @classmethod
    def _printable(cls, value: str) -> str:
        if not value.isprintable():
            raise ValueError("must not contain control characters")
        return value


class AccountDelete(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirmation: Literal["DELETE"]


class ChatWithMessages(BaseModel):
    chat: Chat
    messages: list[Message]


class DataExport(BaseModel):
    exported_at: datetime
    profile: Profile
    shelves: list[Shelf]
    documents: list[Document]
    highlights: list[Highlight]
    bookmarks: list[Bookmark]
    notes: list[Note]
    chats: list[ChatWithMessages]
