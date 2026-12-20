FROM python:3.11-slim AS base

COPY --from=ghcr.io/astral-sh/uv:0.13.15 /uv /usr/local/bin/uv

ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    PYTHONUNBUFFERED=1

WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev

COPY src ./src
COPY alembic.ini ./
COPY migrations ./migrations

# The worker also runs LibreOffice (MPL-2.0), unmodified and as a separate program, to turn Word,
# Excel, PowerPoint, text and Markdown files into pages. Only this image has it; the API does not.
FROM base AS worker
USER root
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        libreoffice-writer-nogui libreoffice-calc-nogui libreoffice-impress-nogui \
        fonts-dejavu-core fonts-liberation \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --create-home app
USER app
ENV KB_SOFFICE_PATH=/usr/bin/soffice \
    PYTHONPATH=/app/src
CMD ["/app/.venv/bin/python", "-m", "kb_api.ingestion.worker"]

# The worker plus the test tools, to run the tests that need the real LibreOffice:
#   docker compose run --rm worker-test
FROM worker AS worker-test
USER root
COPY tests ./tests
RUN uv sync --frozen && chown -R app /app
USER app
CMD ["/app/.venv/bin/pytest", "-q", "-W", "error", "-m", "libreoffice or not libreoffice", "tests/ingestion/test_convert.py"]

# The default image, and the last stage, so a plain build gives the API.
FROM base AS api
# Not root: a flaw in the app must not own the container.
RUN useradd --system --no-create-home app
USER app

EXPOSE 8000
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD ["python", "-c", "import os, urllib.request as u; u.urlopen('http://127.0.0.1:' + os.environ.get('PORT', '8000') + '/api/v1/health', timeout=2)"]
# Listens on $PORT when the host sets one (Railway and similar do), otherwise on 8000.
CMD ["sh", "-c", "exec /app/.venv/bin/uvicorn --app-dir src --factory kb_api.main:create_app --host 0.0.0.0 --port ${PORT:-8000} --no-server-header"]
