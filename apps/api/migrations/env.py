"""Runs migrations as the owner of the tables, over the same async driver the server uses.

The address comes from the KB_ settings (KB_MIGRATION_DATABASE_URL, or KB_DATABASE_URL when that is
not set). A test can pass its own through `config.attributes`.
"""

import asyncio
from typing import Any

from alembic import context
from sqlalchemy import pool
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import create_async_engine

from kb_api.config import get_settings
from kb_api.db.engine import async_url
from kb_api.db.models import Base

config = context.config
target_metadata = Base.metadata


def _settings() -> dict[str, Any]:
    attributes = config.attributes
    if "url" in attributes:
        return {"url": attributes["url"], "app_role": attributes.get("app_role", "kb_app")}
    settings = get_settings()
    owner = settings.migration_database_url or settings.database_url
    return {"url": owner.get_secret_value(), "app_role": settings.app_role}


def _do_run(connection: Connection, app_role: str) -> None:
    # The migration reads the role name from here.
    config.attributes["app_role"] = app_role
    context.configure(connection=connection, target_metadata=target_metadata, compare_type=True)
    with context.begin_transaction():
        context.run_migrations()


async def _run_online() -> None:
    values = _settings()
    engine = create_async_engine(async_url(values["url"]), poolclass=pool.NullPool)
    async with engine.connect() as connection:
        await connection.run_sync(_do_run, values["app_role"])
    await engine.dispose()


if context.is_offline_mode():
    raise SystemExit("Offline migrations are not supported: run against a database.")
asyncio.run(_run_online())
