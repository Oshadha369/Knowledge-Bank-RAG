"""The application. Run it with: uvicorn --factory kb_api.main:create_app"""

import asyncio
import contextlib
import logging
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine
from valkey.asyncio import Valkey

from kb_api.account.supabase_admin import AuthAdmin, NoAdmin, SupabaseAdmin
from kb_api.auth.dependencies import AuthServices
from kb_api.auth.keys import Fetch, KeySet, fetch_over_https
from kb_api.auth.ratelimit import RateLimiter
from kb_api.auth.tokens import TokenVerifier
from kb_api.chat.generation import Generations
from kb_api.config import Settings, get_settings
from kb_api.db.engine import create_engine, session_factory
from kb_api.embeddings import make_provider
from kb_api.errors import install_error_handlers
from kb_api.ingestion.convert import Converter, LibreOfficeConverter
from kb_api.ingestion.queueing import Ingestor, RqIngestor, queue_connection
from kb_api.ingestion.runtime import Runtime
from kb_api.logging_setup import configure_logging
from kb_api.middleware import RequestIdMiddleware
from kb_api.modelusage.factory import make_usage_recorder
from kb_api.observability import configure_error_tracking
from kb_api.rag.factory import make_rag_service
from kb_api.rag.service import RagService
from kb_api.request_context import HEADER
from kb_api.routers import (
    account,
    annotations,
    chat,
    documents,
    health,
    model_status,
    shelves,
)
from kb_api.storage import ObjectStore, S3Store

API_PREFIX = "/api/v1"

log = logging.getLogger("kb_api")


async def open_first_connection(engine: AsyncEngine) -> None:
    """Opens one database connection ahead of the first request.

    Opening one (network, TLS, sign-in) takes over a second on a hosted database, and the first
    person to ask would wait for it. Never fails the server: with no database yet, the first
    request simply opens it later, as before.
    """
    try:
        async with engine.connect() as connection:
            await connection.execute(text("SELECT 1"))
    except Exception:
        log.info("the database was not ready at start; the first request will open a connection")


def create_app(
    settings: Settings | None = None,
    *,
    key_fetch: Fetch | None = None,
    storage: ObjectStore | None = None,
    converter: Converter | None = None,
    ingestor: Callable[[Runtime], Ingestor] | None = None,
    rag: RagService | None = None,
    auth_admin: AuthAdmin | None = None,
) -> FastAPI:
    """`key_fetch`, `storage`, `converter`, `ingestor` and `rag` replace the key download, the file
    store, the converter, the hand-over to the worker and the answering pipeline (tests only)."""
    settings = settings or get_settings()
    configure_logging(settings.log_level)
    configure_error_tracking(settings)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        # Opens no connection until a request needs one, so the server starts without a database.
        engine = create_engine(settings.database_url.get_secret_value())
        app.state.database = session_factory(engine)
        app.state.settings = settings
        file_store = storage or S3Store(
            bucket=settings.storage_bucket,
            access_key_id=settings.storage_access_key_id.get_secret_value(),
            secret_access_key=settings.storage_secret_access_key.get_secret_value(),
            region=settings.storage_region,
            endpoint=settings.storage_endpoint,
            public_endpoint=settings.storage_public_endpoint,
        )
        app.state.storage = file_store
        usage = make_usage_recorder(settings)
        app.state.model_usage = usage
        embedder = make_provider(settings, usage)
        app.state.rag = rag or make_rag_service(settings, embedder, usage)
        app.state.generations = Generations()
        service_key = settings.supabase_service_role_key
        app.state.auth_admin = auth_admin or (
            SupabaseAdmin(settings.supabase_url, service_key.get_secret_value().strip())
            if service_key and service_key.get_secret_value().strip()
            else NoAdmin()
        )
        queue = queue_connection(
            settings.valkey_url.get_secret_value(), socket_connect_timeout=2, socket_timeout=5
        )
        runtime = Runtime(
            factory=app.state.database,
            store=file_store,
            # The web server never converts anything: that is the worker's job.
            converter=converter or LibreOfficeConverter(settings.soffice_path, 1),
            # Nor does it embed: the worker does. Built from the same settings.
            embedder=embedder,
            settings=settings,
        )
        app.state.ingestor = ingestor(runtime) if ingestor else RqIngestor(queue, settings, runtime)
        counters = Valkey.from_url(
            settings.valkey_url.get_secret_value(),
            socket_connect_timeout=1,
            socket_timeout=1,
        )
        keys = KeySet(key_fetch or fetch_over_https(settings.jwks_url))
        app.state.auth = AuthServices(
            verifier=TokenVerifier(keys, settings.jwt_issuer, settings.jwt_audience),
            limiter=RateLimiter(counters),
            per_minute=settings.rate_limit_per_minute,
        )
        warm_up = asyncio.create_task(open_first_connection(engine))
        try:
            yield
        finally:
            warm_up.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await warm_up
            queue.close()
            usage.close()
            await counters.aclose()
            await engine.dispose()

    app = FastAPI(
        title="Knowledge Bank API",
        version="1.1.0",  # the contract version this code implements
        docs_url="/docs" if settings.api_docs else None,
        redoc_url="/redoc" if settings.api_docs else None,
        openapi_url="/openapi.json" if settings.api_docs else None,
        lifespan=lifespan,
    )
    install_error_handlers(app)
    app.include_router(health.router, prefix=API_PREFIX)
    app.include_router(shelves.router, prefix=API_PREFIX)
    app.include_router(documents.router, prefix=API_PREFIX)
    app.include_router(chat.router, prefix=API_PREFIX)
    app.include_router(annotations.router, prefix=API_PREFIX)
    app.include_router(account.router, prefix=API_PREFIX)
    app.include_router(model_status.router, prefix=API_PREFIX)
    # The last one added is outermost, so the id reaches every response, even a refused CORS check.
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type", HEADER],
        expose_headers=[HEADER, "Retry-After"],
    )
    app.add_middleware(RequestIdMiddleware)
    return app
