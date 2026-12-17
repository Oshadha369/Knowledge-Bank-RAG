"""The application. Run it with: uvicorn --factory kb_api.main:create_app"""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from valkey.asyncio import Valkey

from kb_api.auth.dependencies import AuthServices
from kb_api.auth.keys import Fetch, KeySet, fetch_over_https
from kb_api.auth.ratelimit import RateLimiter
from kb_api.auth.tokens import TokenVerifier
from kb_api.config import Settings, get_settings
from kb_api.db.engine import create_engine, session_factory
from kb_api.errors import install_error_handlers
from kb_api.logging_setup import configure_logging
from kb_api.middleware import RequestIdMiddleware
from kb_api.request_context import HEADER
from kb_api.routers import documents, health, shelves
from kb_api.storage import ObjectStore, S3Store

API_PREFIX = "/api/v1"


def create_app(
    settings: Settings | None = None,
    *,
    key_fetch: Fetch | None = None,
    storage: ObjectStore | None = None,
) -> FastAPI:
    """`key_fetch` and `storage` replace the key download and the file store (tests only)."""
    settings = settings or get_settings()
    configure_logging(settings.log_level)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        # Opens no connection until a request needs one, so the server starts without a database.
        engine = create_engine(settings.database_url.get_secret_value())
        app.state.database = session_factory(engine)
        app.state.settings = settings
        app.state.storage = storage or S3Store(
            bucket=settings.storage_bucket,
            access_key_id=settings.storage_access_key_id.get_secret_value(),
            secret_access_key=settings.storage_secret_access_key.get_secret_value(),
            region=settings.storage_region,
            endpoint=settings.storage_endpoint,
            public_endpoint=settings.storage_public_endpoint,
        )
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
        try:
            yield
        finally:
            await counters.aclose()
            await engine.dispose()

    app = FastAPI(
        title="Knowledge Bank API",
        version="1.0.0",  # the contract version this code implements
        docs_url="/docs",
        openapi_url="/openapi.json",
        lifespan=lifespan,
    )
    install_error_handlers(app)
    app.include_router(health.router, prefix=API_PREFIX)
    app.include_router(shelves.router, prefix=API_PREFIX)
    app.include_router(documents.router, prefix=API_PREFIX)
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
