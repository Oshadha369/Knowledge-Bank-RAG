"""Which files are accepted, and a check that a file is what its name says.

Names and types come from the person's browser and can say anything, so the first bytes of the
stored file are checked once it has arrived. This is a first filter, not a full inspection: the
reader in BE-5 opens the file properly and fails it if it is damaged.
"""

import codecs
from dataclasses import dataclass

from kb_api.errors import ApiError

SNIFF_BYTES = 4096


@dataclass(frozen=True)
class FileKind:
    extension: str
    label: str
    # The type stored and served for this kind, whatever the browser said.
    content_type: str
    accepted_types: tuple[str, ...]


_OOXML = "application/vnd.openxmlformats-officedocument"
KINDS: dict[str, FileKind] = {
    kind.extension: kind
    for kind in (
        FileKind("pdf", "PDF", "application/pdf", ("application/pdf",)),
        FileKind(
            "docx",
            "Word",
            f"{_OOXML}.wordprocessingml.document",
            (f"{_OOXML}.wordprocessingml.document",),
        ),
        FileKind(
            "xlsx",
            "Excel",
            f"{_OOXML}.spreadsheetml.sheet",
            (f"{_OOXML}.spreadsheetml.sheet",),
        ),
        FileKind(
            "pptx",
            "PowerPoint",
            f"{_OOXML}.presentationml.presentation",
            (f"{_OOXML}.presentationml.presentation",),
        ),
        FileKind("txt", "text", "text/plain", ("text/plain",)),
        FileKind(
            "md", "Markdown", "text/markdown", ("text/markdown", "text/x-markdown", "text/plain")
        ),
    )
}

UNSUPPORTED = "That file type isn't supported. Use PDF, Word, Excel, PowerPoint, TXT or Markdown."


def clean_filename(filename: str) -> str:
    """The name without any folder part or control characters."""
    name = filename.replace("\\", "/").rsplit("/", 1)[-1]
    return "".join(c for c in name if c.isprintable()).strip()


def kind_of(filename: str, mime_type: str) -> FileKind:
    """The kind of file, or a 422 when the name or the type is not on the list."""
    extension = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    kind = KINDS.get(extension)
    if kind is None or mime_type.split(";")[0].strip().lower() not in kind.accepted_types:
        raise ApiError(422, "unsupported_file_type", UNSUPPORTED, {"field": "filename"})
    return kind


def display_name(filename: str) -> str:
    """The name shown on the shelf: the file name without its ending."""
    stem = filename.rsplit(".", 1)[0] if "." in filename.lstrip(".") else filename
    return (stem.strip() or filename)[:200]


def looks_like(kind: FileKind, start: bytes) -> bool:
    """Do the first bytes of the stored file fit the kind the person said it was?"""
    if kind.extension == "pdf":
        # The PDF header may follow a few stray bytes, but must be at the very start.
        return b"%PDF-" in start[:1024]
    if kind.extension in {"docx", "xlsx", "pptx"}:
        return start.startswith(b"PK\x03\x04")
    # Text: no zero bytes and valid UTF-8 (the cut-off end may split one character).
    if b"\x00" in start:
        return False
    try:
        codecs.getincrementaldecoder("utf-8")().decode(start, final=False)
    except UnicodeDecodeError:
        return False
    return True
