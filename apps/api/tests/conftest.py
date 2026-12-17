"""A real PostgreSQL with pgvector, as the migrations and the server will meet it.

The tests need the database from `docker compose up -d db` (or any pgvector server, whose owner
address is in KB_TEST_ADMIN_URL). Each run makes its own database and its own application role, and
removes both afterwards, so nothing of a developer's data is touched.
"""

import asyncio
import logging
import os
import secrets
import uuid
from collections.abc import AsyncIterator, Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING

import anyio.to_thread
import asyncpg
import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from valkey.asyncio import Valkey

from kb_api.config import Settings
from kb_api.db.engine import create_engine, session_factory
from kb_api.main import create_app

if TYPE_CHECKING:
    from tests.ingestion.support import Setup

API = Path(__file__).resolve().parents[1]
ADMIN_URL = os.environ.get(
    "KB_TEST_ADMIN_URL", "postgresql://postgres:local-only@127.0.0.1:15432/postgres"
)
VALKEY_URL = os.environ.get("KB_TEST_VALKEY_URL", "valkey://127.0.0.1:16379/15")
PROJECT_URL = "https://test-project.supabase.co"
APP_PASSWORD = "test-app-password"  # noqa: S105 - a throwaway role in a throwaway database


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@dataclass(frozen=True)
class Database:
    name: str
    role: str
    owner_url: str
    app_url: str


def _with_database(url: str, name: str) -> str:
    return url.rsplit("/", 1)[0] + "/" + name


def _with_login(url: str, user: str, password: str) -> str:
    scheme, rest = url.split("://", 1)
    host = rest.split("@", 1)[1]
    return f"{scheme}://{user}:{password}@{host}"


def migrate(db: Database, target: str, *, up: bool = True) -> None:
    config = Config(str(API / "alembic.ini"))
    config.set_main_option("script_location", str(API / "migrations"))
    config.attributes["url"] = db.owner_url
    config.attributes["app_role"] = db.role
    (command.upgrade if up else command.downgrade)(config, target)


async def migrate_in_test(db: Database, target: str, *, up: bool = True) -> None:
    """For async tests: the migration starts its own event loop, so it runs in a thread."""
    await anyio.to_thread.run_sync(lambda: migrate(db, target, up=up))


async def _admin(sql: str) -> None:
    try:
        connection = await asyncpg.connect(ADMIN_URL)
    except OSError as problem:  # not skipped: a missing database must fail the run, loudly
        pytest.fail(
            "No test database. Start one with `docker compose up -d db` in the repository root, "
            f"or set KB_TEST_ADMIN_URL ({type(problem).__name__}).",
            pytrace=False,
        )
    try:
        await connection.execute(sql)
    finally:
        await connection.close()


def make_database() -> Database:
    suffix = secrets.token_hex(4)
    db = Database(
        name=f"kb_test_{suffix}",
        role=f"kb_app_t{suffix}",
        owner_url=_with_database(ADMIN_URL, f"kb_test_{suffix}"),
        app_url=_with_login(
            _with_database(ADMIN_URL, f"kb_test_{suffix}"), f"kb_app_t{suffix}", APP_PASSWORD
        ),
    )
    asyncio.run(
        _admin(
            f"CREATE ROLE {db.role} LOGIN PASSWORD '{APP_PASSWORD}' "
            "NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE"
        )
    )
    asyncio.run(_admin(f"CREATE DATABASE {db.name}"))
    return db


def drop_database(db: Database) -> None:
    asyncio.run(_admin(f"DROP DATABASE IF EXISTS {db.name} WITH (FORCE)"))
    asyncio.run(_admin(f"DROP ROLE IF EXISTS {db.role}"))


@pytest.fixture
def fresh_database() -> Iterator[Database]:
    """An empty database with no tables, for testing the migrations themselves."""
    db = make_database()
    yield db
    drop_database(db)


@pytest.fixture(scope="session")
def database() -> Iterator[Database]:
    """One migrated database for all the row-level security tests."""
    db = make_database()
    migrate(db, "head")
    yield db
    drop_database(db)


@pytest.fixture
async def seed(database: Database) -> AsyncIterator["Seed"]:
    """Writes rows as the database owner (a superuser, so row-level security does not apply).

    Every test starts with empty tables: what a test inserts is removed when it ends.
    """
    connection = await asyncpg.connect(database.owner_url)
    try:
        await connection.execute("TRUNCATE profiles CASCADE")
        yield Seed(connection)
    finally:
        await connection.execute("TRUNCATE profiles CASCADE")
        await connection.close()


@pytest.fixture
async def app(database: Database) -> AsyncIterator[async_sessionmaker[AsyncSession]]:
    """Sessions that sign in as the real application role."""
    engine = create_engine(database.app_url)
    try:
        yield session_factory(engine)
    finally:
        await engine.dispose()


def vector(*hot: int) -> str:
    """A 768-number vector as text, with a 1 at each given place and 0 elsewhere."""
    values = [0.0] * 768
    for place in hot:
        values[place] = 1.0
    return "[" + ",".join(str(v) for v in values) + "]"


class Seed:
    """Small helpers that create a person's rows, so each test reads as a story."""

    def __init__(self, connection: asyncpg.Connection) -> None:
        self.db = connection

    async def person(self) -> uuid.UUID:
        person = uuid.uuid4()
        await self.db.execute("INSERT INTO profiles (id, display_name) VALUES ($1, 'Test')", person)
        return person

    async def shelf(self, owner: uuid.UUID, name: str = "Biology") -> uuid.UUID:
        return await self.db.fetchval(
            "INSERT INTO shelves (user_id, name, color, icon, position) "
            "VALUES ($1, $2, 'green', 'book', 0) RETURNING id",
            owner,
            name,
        )

    async def document(self, owner: uuid.UUID, shelf: uuid.UUID, name: str = "Cells") -> uuid.UUID:
        return await self.db.fetchval(
            "INSERT INTO documents (user_id, shelf_id, name, original_filename, mime_type, "
            "size_bytes, storage_key, status) "
            "VALUES ($1, $2, $3, 'cells.pdf', 'application/pdf', 10, $4, 'ready') RETURNING id",
            owner,
            shelf,
            name,
            f"{owner}/{uuid.uuid4()}",
        )

    async def chunk(
        self, owner: uuid.UUID, document: uuid.UUID, index: int = 0, text: str = "cells divide"
    ) -> uuid.UUID:
        return await self.db.fetchval(
            "INSERT INTO document_chunks (user_id, document_id, chunk_index, content, page_start, "
            "page_end, embedding, embedding_model) "
            "VALUES ($1, $2, $3, $4, 1, 1, $5::vector, 'test-model') RETURNING id",
            owner,
            document,
            index,
            text,
            vector(index % 768),
        )

    async def chat(self, owner: uuid.UUID, title: str = "Questions") -> uuid.UUID:
        return await self.db.fetchval(
            "INSERT INTO chats (user_id, title) VALUES ($1, $2) RETURNING id", owner, title
        )

    async def message(
        self, chat: uuid.UUID, role: str = "user", content: str = "Hello"
    ) -> uuid.UUID:
        return await self.db.fetchval(
            "INSERT INTO messages (chat_id, role, content) VALUES ($1, $2, $3) RETURNING id",
            chat,
            role,
            content,
        )

    async def everything(self, owner: uuid.UUID) -> dict[str, uuid.UUID]:
        """One row in every table, all belonging to `owner`."""
        shelf = await self.shelf(owner, f"Shelf of {owner}")
        document = await self.document(owner, shelf)
        chat = await self.chat(owner)
        message = await self.message(chat)
        ids = {"shelf": shelf, "document": document, "chat": chat, "message": message}
        ids["chunk"] = await self.chunk(owner, document)
        await self.db.execute(
            "INSERT INTO highlights (user_id, document_id, page, rects, color) "
            'VALUES ($1, $2, 1, \'[{"x":0,"y":0,"w":1,"h":1}]\', \'yellow\')',
            owner,
            document,
        )
        await self.db.execute(
            "INSERT INTO bookmarks (user_id, document_id, page) VALUES ($1, $2, 1)", owner, document
        )
        await self.db.execute(
            "INSERT INTO notes (user_id, document_id, content) VALUES ($1, $2, 'a note')",
            owner,
            document,
        )
        await self.db.execute(
            "INSERT INTO reading_states (document_id, user_id, last_page, zoom, zoom_mode) "
            "VALUES ($1, $2, 1, 1, 'fit_width')",
            document,
            owner,
        )
        await self.db.execute("INSERT INTO usage_events (user_id, kind) VALUES ($1, 'chat')", owner)
        await self.db.execute("INSERT INTO ingestion_jobs (document_id) VALUES ($1)", document)
        await self.db.execute(
            "INSERT INTO message_mentions (message_id, document_id) VALUES ($1, $2)",
            message,
            document,
        )
        return ids


def make_settings(**changes: object) -> Settings:
    values: dict[str, object] = {
        "database_url": "postgresql://user:secret-pass@localhost:5432/test",
        "supabase_url": PROJECT_URL,
        "valkey_url": VALKEY_URL,
        "embedding_provider": "fake",
        "answer_provider": "fake",
        "storage_bucket": "test-bucket",
        "storage_access_key_id": "test-access-key",
        "storage_secret_access_key": "test-secret-key",
        "storage_endpoint": "https://files.example.test",
        "cors_origins": ["http://localhost:3000"],
        "log_level": "info",
        **changes,
    }
    return Settings(_env_file=None, **values)  # type: ignore[arg-type]


@pytest.fixture
def settings() -> Settings:
    return make_settings()


@pytest.fixture
def client(settings: Settings) -> Iterator[TestClient]:
    app = create_app(settings, key_fetch=_no_keys)
    with TestClient(app, raise_server_exceptions=False) as test_client:
        yield test_client
    logging.getLogger().handlers.clear()


def _no_keys() -> bytes:
    return b'{"keys": []}'


@pytest.fixture
async def counters() -> AsyncIterator[Valkey]:
    """Valkey database 15, emptied before each test: the request counters of an earlier test must
    not count against this one. Tests use database 15 only; the stack's own data is in database 0."""
    client = Valkey.from_url(VALKEY_URL, socket_connect_timeout=2)
    try:
        await client.flushdb()
    except OSError as problem:
        pytest.fail(
            "No test Valkey. Start one with `docker compose up -d cache` in the repository root, "
            f"or set KB_TEST_VALKEY_URL ({type(problem).__name__}).",
            pytrace=False,
        )
    except Exception as problem:  # the client raises its own error type when it cannot connect
        pytest.fail(
            f"No test Valkey: {type(problem).__name__}. `docker compose up -d cache`.",
            pytrace=False,
        )
    try:
        yield client
    finally:
        await client.aclose()


@pytest.fixture
async def setup(database: Database, seed: Seed) -> AsyncIterator["Setup"]:
    """A book-making helper for the ingestion and answer tests (see tests/ingestion/support.py)."""
    from tests.ingestion.support import Setup

    engine = create_engine(database.app_url)
    try:
        yield Setup(seed, session_factory(engine), database)
    finally:
        await engine.dispose()
