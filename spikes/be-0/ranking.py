"""Rank fusion, and checking the source markers of a finished answer."""

import re
from collections.abc import Hashable, Sequence
from typing import TypeVar

T = TypeVar("T", bound=Hashable)
MARKER = re.compile(r"\[(\d+(?:\s*,\s*\d+)*)\]")


def reciprocal_rank_fusion(rankings: Sequence[Sequence[T]], k: int = 60) -> list[T]:
    scores: dict[T, float] = {}
    for ranking in rankings:
        for position, item in enumerate(ranking, start=1):
            scores[item] = scores.get(item, 0.0) + 1.0 / (k + position)
    return sorted(scores, key=lambda item: -scores[item])


def cited(answer: str, passages: int) -> tuple[list[int], list[int]]:
    """The source numbers an answer uses: those that exist, and those that were invented."""
    numbers: list[int] = []
    for group in MARKER.findall(answer):
        for number in (int(part) for part in group.split(",")):
            if number not in numbers:
                numbers.append(number)
    real = [n for n in numbers if 1 <= n <= passages]
    return real, [n for n in numbers if n not in real]
