"""Turning text into vectors (BE-6)."""

from kb_api.embeddings.errors import ProviderBusy, ProviderRejected
from kb_api.embeddings.provider import DIMENSIONS, EmbeddingProvider
from kb_api.embeddings.service import embed_texts, make_provider

__all__ = [
    "DIMENSIONS",
    "EmbeddingProvider",
    "ProviderBusy",
    "ProviderRejected",
    "embed_texts",
    "make_provider",
]
