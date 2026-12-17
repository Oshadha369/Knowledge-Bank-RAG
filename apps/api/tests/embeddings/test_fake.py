import math

import pytest

from kb_api.embeddings import DIMENSIONS
from kb_api.embeddings.fake import FakeEmbedder
from kb_api.embeddings.provider import is_valid_vector

pytestmark = pytest.mark.anyio


def dot(a: list[float], b: list[float]) -> float:
    return sum(x * y for x, y in zip(a, b, strict=True))


async def test_one_vector_per_text_of_the_right_size_and_length() -> None:
    vectors = await FakeEmbedder().embed(["cells divide", "the moon", ""])
    assert len(vectors) == 3
    assert all(is_valid_vector(v) and len(v) == DIMENSIONS for v in vectors)
    assert all(math.isclose(dot(v, v), 1.0, rel_tol=1e-9) for v in vectors)  # empty text too


async def test_the_same_text_always_gives_the_same_vector() -> None:
    first, again = (
        await FakeEmbedder().embed(["Cells divide."]),
        await FakeEmbedder().embed(["cells DIVIDE"]),
    )
    assert first == again  # case and punctuation do not matter


async def test_texts_that_share_words_are_closer_than_texts_that_do_not() -> None:
    query, near, far = await FakeEmbedder().embed(
        ["how do cells divide", "cells divide by mitosis", "the stock market fell sharply"]
    )
    assert dot(query, near) > dot(query, far)
