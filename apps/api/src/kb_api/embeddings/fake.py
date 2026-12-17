"""A stand-in model that needs no account. Words that two texts share give vectors that point the
same way, so search tests can find the right passage. Not for real use: it knows no meanings."""

import hashlib
import math
import re

from kb_api.embeddings.provider import DIMENSIONS

WORD = re.compile(r"\w+", re.UNICODE)


class FakeEmbedder:
    model = "fake-hash-768"

    async def embed(self, texts: list[str]) -> list[list[float]]:
        return [self._vector(text) for text in texts]

    @staticmethod
    def _vector(text: str) -> list[float]:
        vector = [0.0] * DIMENSIONS
        for word in WORD.findall(text.lower()):
            digest = hashlib.sha256(word.encode()).digest()
            vector[int.from_bytes(digest[:4], "big") % DIMENSIONS] += 1.0
        length = math.sqrt(sum(x * x for x in vector))
        if length == 0:  # no words: a fixed direction, since a zero vector has no cosine
            vector[0] = 1.0
            return vector
        return [x / length for x in vector]
