"""The shapes of annotation requests and answers, as written in contracts/openapi.yaml.

A test compares them with the contract, so a change here without a change there fails.
"""

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

from kb_api.library.schemas import PageInfo

HighlightColor = Literal["yellow", "green", "blue", "pink", "orange"]
ZoomMode = Literal["fit_width", "custom"]
MAX_RECTS = 200  # a highlight over a whole page is a few dozen lines; this is only a ceiling
MAX_PAGE = 100_000


def _clean(value: str) -> str:
    """Plain text: new lines and tabs are fine, other control characters are not."""
    if any(not (c.isprintable() or c in "\n\t") for c in value):
        raise ValueError("must not contain control characters")
    return value


class _Request(BaseModel):
    model_config = ConfigDict(extra="forbid")


class _Response(BaseModel):
    model_config = ConfigDict(from_attributes=True)


Fraction = Annotated[float, Field(ge=0, le=1, allow_inf_nan=False)]
Page = Annotated[int, Field(ge=1, le=MAX_PAGE, strict=True)]


class Rect(BaseModel):
    model_config = ConfigDict(extra="forbid")
    x: Fraction
    y: Fraction
    w: Fraction
    h: Fraction


class Highlight(_Response):
    id: UUID
    document_id: UUID
    page: int
    rects: list[Rect]
    color: HighlightColor
    text_excerpt: str | None
    note: str | None
    created_at: datetime
    updated_at: datetime


class HighlightPage(PageInfo):
    items: list[Highlight]


class HighlightCreate(_Request):
    page: Page
    rects: list[Rect] = Field(min_length=1, max_length=MAX_RECTS)
    color: HighlightColor
    text_excerpt: Annotated[str, StringConstraints(max_length=5000)] | None = None
    note: Annotated[str, StringConstraints(max_length=5000)] | None = None

    @field_validator("text_excerpt", "note")
    @classmethod
    def _text(cls, value: str | None) -> str | None:
        return value if value is None else _clean(value)


class HighlightUpdate(_Request):
    color: HighlightColor | None = None
    note: Annotated[str, StringConstraints(max_length=5000)] | None = None  # null removes it

    @field_validator("note")
    @classmethod
    def _text(cls, value: str | None) -> str | None:
        return value if value is None else _clean(value)

    @model_validator(mode="after")
    def _something(self) -> "HighlightUpdate":
        if not self.model_fields_set:
            raise ValueError("send at least one thing to change")
        if "color" in self.model_fields_set and self.color is None:
            raise ValueError("color cannot be null")
        return self


class Bookmark(_Response):
    id: UUID
    document_id: UUID
    page: int
    label: str | None
    created_at: datetime


class BookmarkPage(PageInfo):
    items: list[Bookmark]


class BookmarkCreate(_Request):
    page: Page
    label: Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)] | None = None

    @field_validator("label")
    @classmethod
    def _text(cls, value: str | None) -> str | None:
        return value if value is None else _clean(value)


class Note(_Response):
    id: UUID
    document_id: UUID | None
    title: str | None
    content: str
    created_at: datetime
    updated_at: datetime


class NotePage(PageInfo):
    items: list[Note]


Content = Annotated[str, StringConstraints(min_length=1, max_length=20000)]
Title = Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)]


class NoteCreate(_Request):
    document_id: UUID | None = None
    title: Title | None = None
    content: Content

    @field_validator("title", "content")
    @classmethod
    def _text(cls, value: str | None) -> str | None:
        return value if value is None else _clean(value)


class NoteUpdate(_Request):
    title: Title | None = None  # null removes it
    content: Content | None = None

    @field_validator("title", "content")
    @classmethod
    def _text(cls, value: str | None) -> str | None:
        return value if value is None else _clean(value)

    @model_validator(mode="after")
    def _something(self) -> "NoteUpdate":
        if not self.model_fields_set:
            raise ValueError("send at least one thing to change")
        if "content" in self.model_fields_set and self.content is None:
            raise ValueError("content cannot be null")
        return self


class ReadingState(_Response):
    last_page: int
    zoom: float
    zoom_mode: ZoomMode
    updated_at: datetime | None


class ReadingStateInput(_Request):
    last_page: Page
    zoom: Annotated[float, Field(ge=0.25, le=5, allow_inf_nan=False)]
    zoom_mode: ZoomMode
