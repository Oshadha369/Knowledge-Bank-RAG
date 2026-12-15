import logging
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from kb_api.config import Settings
from kb_api.main import create_app


@pytest.fixture
def settings() -> Settings:
    return Settings(
        database_url="postgresql://user:secret-pass@localhost:5432/test",  # type: ignore[arg-type]
        cors_origins=["http://localhost:3000"],
        log_level="info",
        _env_file=None,  # type: ignore[call-arg]
    )


@pytest.fixture
def client(settings: Settings) -> Iterator[TestClient]:
    app = create_app(settings)
    with TestClient(app, raise_server_exceptions=False) as test_client:
        yield test_client
    logging.getLogger().handlers.clear()
