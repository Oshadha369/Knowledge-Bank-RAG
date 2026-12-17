from typing import Annotated

from fastapi import Depends, Query, Request

from kb_api.config import Settings
from kb_api.storage import ObjectStore


def _store(request: Request) -> ObjectStore:
    store: ObjectStore = request.app.state.storage
    return store


def _settings(request: Request) -> Settings:
    settings: Settings = request.app.state.settings
    return settings


Storage = Annotated[ObjectStore, Depends(_store)]
AppSettings = Annotated[Settings, Depends(_settings)]
Limit = Annotated[int, Query(ge=1, le=100)]
Cursor = Annotated[str | None, Query(max_length=512)]
