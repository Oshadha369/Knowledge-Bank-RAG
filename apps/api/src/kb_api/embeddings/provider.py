"""The one thing the rest of the app knows about embedding models."""

import math
from typing import Protocol

DIMENSIONS = 768  # matches the database column and the HNSW index (DESIGN.md section 10)


class EmbeddingProvider(Protocol):
    model: str  # saved with every passage, so books can be embedded again with a newer model

    async def embed(self, texts: list[str]) -> list[list[float]]:
        """One vector of `DIMENSIONS` numbers per text, in the same order. One text, one vector:
        a list given to a model as a single input can be merged into one."""


def is_valid_vector(vector: object) -> bool:
    return (
        isinstance(vector, list)
        and len(vector) == DIMENSIONS
        and all(isinstance(x, int | float) and math.isfinite(x) for x in vector)
    )
