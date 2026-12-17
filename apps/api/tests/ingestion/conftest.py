from collections.abc import AsyncIterator

import pytest

from kb_api.db.engine import create_engine, session_factory
from tests.conftest import Database, Seed
from tests.ingestion.support import Setup


@pytest.fixture
async def setup(database: Database, seed: Seed) -> AsyncIterator[Setup]:
    engine = create_engine(database.app_url)
    try:
        yield Setup(seed, session_factory(engine), database)
    finally:
        await engine.dispose()
