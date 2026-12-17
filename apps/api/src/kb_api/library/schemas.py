"""The shapes of requests and answers, as written in contracts/openapi.yaml.

A test compares them with the contract, so a change here without a change there fails.
"""

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

ShelfColor = Literal["red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"]
ShelfIcon = Literal[
    "book",
    "library",
    "graduation-cap",
    "flask-conical",
    "landmark",
    "briefcase",
    "calculator",
    "globe",
    "lightbulb",
    "heart",
    "music",
    "palette",
]
DocumentStatus = Literal["uploading", "processing", "ready", "failed"]

SHELF_COLORS: tuple[str, ...] = ShelfColor.__args__  # type: ignore[attr-defined]


def _printable(value: str) -> str:
    if not value.isprintable():
        raise ValueError("must not contain control characters")
    return value


Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
DocName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


class _Request(BaseModel):
    # An unknown field is almost always a typo: say so instead of ignoring it.
    model_config = ConfigDict(extra="forbid")


class _Response(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class PageInfo(_Response):
    next_cursor: str | None


class Shelf(_Response):
    id: UUID
    name: str
    color: ShelfColor
    icon: ShelfIcon
    position: int = Field(ge=0)
    document_count: int = Field(ge=0)
    created_at: datetime
    updated_at: datetime


class ShelfPage(PageInfo):
    items: list[Shelf]


class ShelfCreate(_Request):
    name: Name
    color: ShelfColor | None = None
    icon: ShelfIcon | None = None

    @model_validator(mode="after")
    def _check(self) -> "ShelfCreate":
        _printable(self.name)
        return self


class ShelfUpdate(_Request):
    name: Name | None = None
    color: ShelfColor | None = None
    icon: ShelfIcon | None = None
    position: int | None = Field(default=None, ge=0, strict=True)

    @model_validator(mode="after")
    def _check(self) -> "ShelfUpdate":
        if not self.model_fields_set:
            raise ValueError("send at least one thing to change")
        if self.name is not None:
            _printable(self.name)
        # A field that is present must have a value: null is not a way to "unset" anything here.
        for field in self.model_fields_set:
            if getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null")
        return self


class Document(_Response):
    id: UUID
    shelf_id: UUID
    name: str
    original_filename: str
    mime_type: str
    size_bytes: int = Field(ge=1, strict=True)
    status: DocumentStatus
    error_message: str | None
    page_count: int | None
    created_at: datetime
    updated_at: datetime


class DocumentPage(PageInfo):
    items: list[Document]


class DocumentUpdate(_Request):
    name: DocName | None = None
    shelf_id: UUID | None = None

    @model_validator(mode="after")
    def _check(self) -> "DocumentUpdate":
        if not self.model_fields_set:
            raise ValueError("send at least one thing to change")
        for field in self.model_fields_set:
            if getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null")
        if self.name is not None:
            _printable(self.name)
        return self


class UploadRequest(_Request):
    shelf_id: UUID
    filename: Annotated[str, StringConstraints(min_length=1, max_length=255)]
    mime_type: Annotated[str, StringConstraints(min_length=1, max_length=200)]
    size_bytes: int = Field(ge=1, strict=True)


class UploadTarget(_Response):
    url: str
    method: Literal["PUT"]
    headers: dict[str, str]
    expires_in: int


class UploadTicket(_Response):
    document: Document
    upload: UploadTarget


class SignedUrl(_Response):
    url: str
    expires_in: int


class DocumentStatusResult(_Response):
    id: UUID
    status: DocumentStatus
