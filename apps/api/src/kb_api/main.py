"""The application. Run it with: uvicorn --factory kb_api.main:create_app"""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from kb_api.config import Settings, get_settings
from kb_api.db.engine import create_engine, session_factory
from kb_api.errors import install_error_handlers
from kb_api.logging_setup import configure_logging
from kb_api.middleware import RequestIdMiddleware
from kb_api.request_context import HEADER
from kb_api.routers import health

API_PREFIX = "/api/v1"


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    configure_logging(settings.log_level)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        # Opens no connection until a request needs one, so the server starts without a database.
        engine = create_engine(settings.database_url.get_secret_value())
        app.state.database = session_factory(engine)
        try:
            yield
        finally:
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
