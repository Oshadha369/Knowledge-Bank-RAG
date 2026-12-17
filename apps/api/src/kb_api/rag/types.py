"""What flows through the answer pipeline."""

from dataclasses import dataclass, field
from uuid import UUID


@dataclass(frozen=True)
class Passage:
    chunk_id: UUID
    document_id: UUID
    document_name: str
    page: int
    text: str


@dataclass(frozen=True)
class Citation:
    index: int  # the number shown in the answer as [1]
    document_id: UUID
    document_name: str
    page: int
    quote: str


@dataclass(frozen=True)
class Token:
    """A piece of the answer, as the model wrote it. Markers may still be wrong at this point."""

    text: str


@dataclass(frozen=True)
class Finished:
    """The checked answer. `content` replaces everything streamed so far."""

    content: str
    citations: list[Citation]
    not_found: bool
    removed_markers: list[int] = field(default_factory=list)  # numbers the model made up
    passages_used: int = 0
