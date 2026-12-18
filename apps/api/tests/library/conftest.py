"""Shelves and documents, tested through real HTTP requests, a real token, a real database and a
file store kept in memory (the S3 calls themselves are tested in test_storage.py)."""

import asyncio
import uuid
from collections.abc import Iterator
from typing import Any

import asyncpg
import pytest
from fastapi.testclient import TestClient
from valkey.asyncio import Valkey

from kb_api.ingestion.queueing import InlineIngestor
from kb_api.main import create_app
from kb_api.rag.service import RagService
from kb_api.storage import SignedRequest, StorageUnavailable, StoredObject
from tests.auth.support import Signer, Source
from tests.conftest import VALKEY_URL, Database, make_settings
from tests.pdfs import make_pdf

from .fakes import FakeConverter

ES = Signer("key-es")
PDF = make_pdf(["Cell biology notes about the nucleus and the membrane."])


class FakeStore:
    """The file store in a dictionary, with the same behaviour the API relies on."""

    def __init__(self) -> None:
        self.files: dict[str, bytes] = {}
        self.deleted: list[str] = []
        self.copies: list[tuple[str, str]] = []
        self.down = False

    def sign_upload(
        self, key: str, *, content_type: str, size: int, expires_in: int
    ) -> SignedRequest:
        return SignedRequest(
            url=f"https://files.example.test/{key}?sig=upload",
            method="PUT",
            headers={"Content-Type": content_type},
            expires_in=expires_in,
        )

    def sign_download(
        self, key: str, *, expires_in: int, content_type: str, filename: str | None
    ) -> str:
        return f"https://files.example.test/{key}?sig=get&type={content_type}&name={filename}"

    async def stat(self, key: str) -> StoredObject | None:
        self._check()
        data = self.files.get(key)
        return None if data is None else StoredObject(size=len(data), etag=_etag(data))

    async def read_start(self, key: str, count: int) -> bytes:
        self._check()
        return self.files[key][:count]

    async def copy(self, source: str, target: str, *, if_etag: str) -> None:
        self._check()
        data = self.files[source]
        if _etag(data) != if_etag:
            raise StorageUnavailable("the file changed")  # what a failed If-Match looks like
        self.files[target] = data
        self.copies.append((source, target))

    async def download(self, key: str, *, max_bytes: int) -> bytes:
        self._check()
        data = self.files[key]
        if len(data) > max_bytes:
            raise StorageUnavailable("too large")
        return data

    async def upload(self, key: str, data: bytes, *, content_type: str) -> None:
        self._check()
        self.files[key] = data

    async def delete(self, keys: list[str]) -> None:
        self._check()
        for key in keys:
            self.files.pop(key, None)
            self.deleted.append(key)

    def _check(self) -> None:
        if self.down:
            raise StorageUnavailable("down")


def _etag(data: bytes) -> str:
    return f'"{hash(data)}"'


def run(coro: Any) -> Any:
    return asyncio.run(coro)


def owner_query(database: Database, sql: str, *args: Any) -> list[asyncpg.Record]:
    async def go() -> list[asyncpg.Record]:
        connection = await asyncpg.connect(database.owner_url)
        try:
            return list(await connection.fetch(sql, *args))
        finally:
            await connection.close()

    return run(go())


class Person:
    def __init__(self, http: TestClient) -> None:
        self.id = uuid.uuid4()
        self.http = http
        self.headers = {"Authorization": f"Bearer {ES.token({'sub': str(self.id)})}"}

    def get(self, path: str, **kw: Any) -> Any:
        return self.http.get(f"/api/v1{path}", headers=self.headers, **kw)

    def post(self, path: str, body: Any = None) -> Any:
        return self.http.post(f"/api/v1{path}", headers=self.headers, json=body)

    def patch(self, path: str, body: Any) -> Any:
        return self.http.patch(f"/api/v1{path}", headers=self.headers, json=body)

    def delete(self, path: str) -> Any:
        return self.http.delete(f"/api/v1{path}", headers=self.headers)

    def shelf(self, name: str = "Biology", **fields: Any) -> dict[str, Any]:
        response = self.post("/shelves", {"name": name, **fields})
        assert response.status_code == 201, response.text
        body: dict[str, Any] = response.json()
        return body

    def upload(
        self,
        shelf_id: str,
        store: "FakeStore",
        *,
        filename: str = "notes.pdf",
        mime_type: str = "application/pdf",
        data: bytes = PDF,
        put: bool = True,
    ) -> dict[str, Any]:
        """Asks for an upload link and, unless told not to, 'uploads' the file."""
        response = self.post(
            "/documents/upload-url",
            {
                "shelf_id": shelf_id,
                "filename": filename,
                "mime_type": mime_type,
                "size_bytes": len(data),
            },
        )
        assert response.status_code == 201, response.text
        ticket: dict[str, Any] = response.json()
        if put:
            store.files[f"staging/{self.id}/{ticket['document']['id']}"] = data
        return ticket


@pytest.fixture
def store() -> FakeStore:
    return FakeStore()


@pytest.fixture
def converter() -> FakeConverter:
    return FakeConverter()


@pytest.fixture
def limits() -> dict[str, Any]:
    """Settings a test module may change (override this fixture there)."""
    return {}


@pytest.fixture
def rag() -> RagService | None:
    """The answering pipeline a test module may replace (None: the one the settings describe)."""
    return None


@pytest.fixture
def auth_admin() -> Any:
    """The stand-in for Supabase's admin API (None: the one the settings describe)."""
    return None


@pytest.fixture
def web(
    database: Database,
    store: FakeStore,
    limits: dict[str, Any],
    converter: FakeConverter,
    rag: RagService | None,
    auth_admin: Any,
) -> Iterator[TestClient]:
    async def prepare() -> None:
        connection = await asyncpg.connect(database.owner_url)
        client = Valkey.from_url(VALKEY_URL, socket_connect_timeout=2)
        try:
            await connection.execute("TRUNCATE profiles CASCADE")
            await client.flushdb()
        except OSError as problem:
            pytest.fail(f"No test Valkey ({type(problem).__name__}): `docker compose up -d cache`.")
        finally:
            await connection.close()
            await client.aclose()

    run(prepare())
    config = make_settings(database_url=database.app_url, **{"max_file_bytes": 10_000, **limits})
    app = create_app(
        config,
        key_fetch=Source(ES),
        storage=store,
        converter=converter,
        ingestor=InlineIngestor,
        rag=rag,
        auth_admin=auth_admin,
    )
    with TestClient(app, raise_server_exceptions=False) as client:
        yield client


@pytest.fixture
def ann(web: TestClient) -> Person:
    return Person(web)


@pytest.fixture
def ben(web: TestClient) -> Person:
    return Person(web)
