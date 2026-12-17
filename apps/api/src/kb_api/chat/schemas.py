"""The shapes of chat requests and answers, as written in contracts/openapi.yaml.

A test compares them with the contract, so a change here without a change there fails.
"""

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

from kb_api.library.schemas import PageInfo

Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
MAX_QUESTION = 4000
MAX_MENTIONS = 20


def _printable(value: str) -> str:
    # Tabs and new lines are fine in a question; other control characters are not.
    if any(not (c.isprintable() or c in "\n\t") for c in value):
        raise ValueError("must not contain control characters")
    return value


class _Request(BaseModel):
    model_config = ConfigDict(extra="forbid")


class _Response(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class Chat(_Response):
    id: UUID
    title: str
    created_at: datetime
    updated_at: datetime


class ChatPage(PageInfo):
    items: list[Chat]


class ChatCreate(_Request):
    title: Title | None = None

    @field_validator("title")
    @classmethod
    def _title(cls, value: str | None) -> str | None:
        return value if value is None else _printable(value)


class ChatUpdate(_Request):
    title: Title

    @field_validator("title")
    @classmethod
    def _title(cls, value: str) -> str:
        return _printable(value)


class Citation(_Response):
    index: int = Field(ge=1)
    document_id: UUID
    document_name: str
    document_available: bool
    page: int = Field(ge=1)
    quote: str | None


class Message(_Response):
    id: UUID
    chat_id: UUID
    role: Literal["user", "assistant"]
    content: str
    citations: list[Citation]
    mentioned_document_ids: list[UUID]
    incomplete: bool
    created_at: datetime


class MessagePage(PageInfo):
    items: list[Message]


class MessageCreate(_Request):
    content: Annotated[str, StringConstraints(min_length=1, max_length=MAX_QUESTION)]
    mentioned_document_ids: list[UUID] = Field(default_factory=list, max_length=MAX_MENTIONS)
    shelf_id: UUID | None = None

    @field_validator("content")
    @classmethod
    def _content(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("must not be blank")
        return _printable(value)
