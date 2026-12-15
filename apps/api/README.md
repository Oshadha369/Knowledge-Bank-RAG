# Knowledge Bank API

The backend, built one phase at a time ([PLAN.md](../../PLAN.md)). It implements the contract in
[contracts/openapi.yaml](../../contracts/openapi.yaml), which the web app already uses. So far it
has the foundation only: settings, the error body, request ids, logging and a health check.

## Start everything

From the repository root:

```bash
docker compose up --build
```

This starts the API (http://localhost:8000), PostgreSQL with pgvector and Valkey. Swagger is at
http://localhost:8000/docs and the health check at http://localhost:8000/api/v1/health. Stop it
with `docker compose down`, or `docker compose down -v` to delete the database too.

## Work on the code

Python 3.11 and [uv](https://docs.astral.sh/uv/) are needed (`python -m pip install --user uv`).
Run these in this folder; on this machine write `python -m uv` where the lines say `uv`.

```bash
uv sync                                  # install the locked dependencies
cp .env.example .env                     # then adjust it; .env is never committed
uv run uvicorn --app-dir src --factory kb_api.main:create_app --reload
uv run ruff format . && uv run ruff check .
uv run mypy
uv run pytest -q -W error
```

## Settings

Read from `KB_` environment variables, or from `.env`. A missing or invalid one stops the server
and names it. See [.env.example](.env.example).

| Variable | Meaning |
| --- | --- |
| `KB_DATABASE_URL` | PostgreSQL address. Required. Not used until BE-2 |
| `KB_CORS_ORIGINS` | Web addresses allowed to call the API, comma-separated. No `*` |
| `KB_LOG_LEVEL` | `debug`, `info`, `warning` or `error` |

## Rules for new code

- Routers handle HTTP only, services hold the rules, repositories hold the SQL.
- Fail with `ApiError(status, code, message)`. The message is shown to people, so keep it friendly.
- Never log request bodies, tokens, queries or document text.
- A change to the API starts in `contracts/openapi.yaml`; see the project's `CLAUDE.md`.
