"""Shared by the ingestion tests: a book in the state `complete` leaves it in, a runtime built
from fakes, and ways to look at the result."""

import uuid
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from kb_api.embeddings.fake import FakeEmbedder
from kb_api.ingestion.pipeline import Runtime, process_document
from tests.conftest import Database, Seed, make_settings
from tests.library.conftest import FakeStore
from tests.library.fakes import FakeConverter

MIME = {
    "pdf": "application/pdf",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "txt": "text/plain",
    "md": "text/markdown",
}


class Setup:
    def __init__(self, seed: Seed, factory: async_sessionmaker[AsyncSession], database: Database):
        self.seed, self.factory, self.database = seed, factory, database
        self.store = FakeStore()
        self.converter = FakeConverter()
        self.embedder: Any = FakeEmbedder()
        self.owner: uuid.UUID | None = None  # the first person made; the default owner of books
        self._shelves: dict[uuid.UUID, uuid.UUID] = {}
        self._owner_of: dict[uuid.UUID, uuid.UUID] = {}

    def runtime(self, **settings: Any) -> Runtime:
        return Runtime(
            factory=self.factory,
            store=self.store,
            converter=self.converter,
            embedder=self.embedder,
            settings=make_settings(database_url=self.database.app_url, **settings),
        )

    async def person(self) -> uuid.UUID:
        person = await self.seed.person()
        self.owner = self.owner or person
        return person

    async def book(
        self,
        data: bytes,
        extension: str = "pdf",
        status: str = "processing",
        *,
        name: str = "Book",
        owner: uuid.UUID | None = None,
        shelf: uuid.UUID | None = None,
    ) -> uuid.UUID:
        """A book in the state `complete` leaves it in: the file is in its final place."""
        owner = owner or self.owner or await self.person()
        if shelf is None:
            if owner not in self._shelves:
                self._shelves[owner] = await self.seed.shelf(owner)
            shelf = self._shelves[owner]
        key = f"{owner}/{uuid.uuid4()}/original"
        document = await self.seed.db.fetchval(
            "INSERT INTO documents (user_id, shelf_id, name, original_filename, mime_type, "
            "size_bytes, storage_key, status) VALUES ($1, $2, $8, $3, $4, $5, $6, $7) "
            "RETURNING id",
            owner,
            shelf,
            f"book.{extension}",
            MIME[extension],
            len(data),
            key,
            status,
            name,
        )
        await self.seed.db.execute(
            "INSERT INTO ingestion_jobs (document_id, status) VALUES ($1, 'queued')", document
        )
        self.store.files[key] = data
        self._owner_of[uuid.UUID(str(document))] = owner
        return uuid.UUID(str(document))

    async def run(self, document: uuid.UUID, *, last: bool = True, **settings: Any) -> None:
        await process_document(
            self.runtime(**settings), self._owner_of[document], document, last_attempt=last
        )

    async def row(self, document: uuid.UUID) -> Any:
        return await self.seed.db.fetchrow("SELECT * FROM documents WHERE id = $1", document)

    async def chunks(self, document: uuid.UUID) -> list[Any]:
        return list(
            await self.seed.db.fetch(
                "SELECT chunk_index, content, page_start, page_end, embedding IS NULL AS no_vector,"
                " embedding_model FROM document_chunks WHERE document_id = $1 ORDER BY chunk_index",
                document,
            )
        )

    async def job(self, document: uuid.UUID) -> Any:
        return await self.seed.db.fetchrow(
            "SELECT status, attempts, error, started_at, finished_at FROM ingestion_jobs "
            "WHERE document_id = $1",
            document,
        )
