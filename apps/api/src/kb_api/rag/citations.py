"""Checking the source numbers of a finished answer against the passages that were sent."""

import re

from kb_api.rag.prompt import NOT_FOUND
from kb_api.rag.types import Citation, Passage

MARKER = re.compile(r"\[(\d+(?:\s*,\s*\d+)*)\]")
QUOTE_LENGTH = 200


def numbers_in(answer: str) -> list[int]:
    found: list[int] = []
    for group in MARKER.findall(answer):
        for part in group.split(","):
            number = int(part)
            if number not in found:
                found.append(number)
    return found


def is_not_found(answer: str) -> bool:
    return answer.strip().rstrip(".").lower() == NOT_FOUND.rstrip(".").lower()


def remove_invented(answer: str, passages: int) -> tuple[str, list[int]]:
    """The answer without source numbers that match no passage, and the numbers removed."""
    removed: list[int] = []

    def fix(match: re.Match[str]) -> str:
        numbers = [int(p) for p in match.group(1).split(",")]
        real = [n for n in numbers if 1 <= n <= passages]
        removed.extend(n for n in numbers if n not in real and n not in removed)
        return f"[{', '.join(map(str, real))}]" if real else ""

    cleaned = MARKER.sub(fix, answer)
    return re.sub(r"[ \t]+([.,;:!?])", r"\1", re.sub(r"[ \t]{2,}", " ", cleaned)).strip(), removed


def quote_of(text: str) -> str:
    flat = " ".join(text.split())
    return flat if len(flat) <= QUOTE_LENGTH else flat[: QUOTE_LENGTH - 1].rstrip() + "…"


def citations_for(answer: str, passages: list[Passage]) -> list[Citation]:
    return [
        Citation(
            index=n,
            document_id=passages[n - 1].document_id,
            document_name=passages[n - 1].document_name,
            page=passages[n - 1].page,
            quote=quote_of(passages[n - 1].text),
        )
        for n in numbers_in(answer)
        if 1 <= n <= len(passages)
    ]
