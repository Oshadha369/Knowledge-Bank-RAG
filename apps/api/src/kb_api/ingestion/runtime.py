"""What reading a book needs from the outside world."""

from dataclasses import dataclass

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from kb_api.config import Settings
from kb_api.embeddings import EmbeddingProvider
from kb_api.ingestion.convert import Converter
from kb_api.storage import ObjectStore


@dataclass(frozen=True)
class Runtime:
    factory: async_sessionmaker[AsyncSession]
    store: ObjectStore
    converter: Converter
    embedder: EmbeddingProvider
    settings: Settings
