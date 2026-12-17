"""Splits page text into passages. A passage never crosses a page, so its citation is exact.

About 4 characters to a token: 3,000 characters is roughly 750 tokens, with 400 of overlap
(spikes/be-0/FINDINGS.md: this size worked and kept every citation exact).
"""

import re
from dataclasses import dataclass

SIZE = 3000
OVERLAP = 400


@dataclass(frozen=True)
class Chunk:
    page: int
    text: str


def clean(text: str) -> str:
    # U+FFFE is what PDFium puts where a word was hyphenated across two lines.
    text = text.replace("\x00", "").replace("\ufffe", "").replace("\r\n", "\n").replace("\r", "\n")
    return re.sub(r"[ \t]+", " ", text).strip()


def chunk_pages(pages: list[str], size: int = SIZE, overlap: int = OVERLAP) -> list[Chunk]:
    chunks: list[Chunk] = []
    for number, raw in enumerate(pages, start=1):
        text = clean(raw)
        start = 0
        while start < len(text):
            end = min(start + size, len(text))
            if end < len(text):
                # Break at a space or line end rather than inside a word.
                space = max(text.rfind(" ", start, end), text.rfind("\n", start, end))
                if space > start + overlap:
                    end = space
            piece = text[start:end].strip()
            if piece:
                chunks.append(Chunk(number, piece))
            if end == len(text):
                break
            start = end - overlap
            # Start the next passage at a word, not in the middle of one.
            boundary = text.find(" ", start, end)
            if boundary != -1:
                start = boundary + 1
    return chunks
