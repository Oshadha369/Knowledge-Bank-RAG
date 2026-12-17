# Knowledge Bank API

The backend, built one phase at a time ([PLAN.md](../../PLAN.md)). It implements the contract in
[contracts/openapi.yaml](../../contracts/openapi.yaml), which the web app already uses. So far it
has the foundation (settings, the error body, request ids, logging, a health check) and the database
(tables, migrations, row-level security). The endpoints come in later phases.

## Start everything

From the repository root:

```bash
docker compose up --build
```

This starts PostgreSQL with pgvector and Valkey, brings the schema up to date (the `migrate` step,
which stops when done), then starts the API (http://localhost:8000). Swagger is at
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

## The database

- **Two roles.** The schema is changed by the owner (`postgres` here) and used by `kb_app`, a role that
  cannot skip row-level security, create tables or truncate. The server signs in as `kb_app`.
- **Change the schema:** `uv run alembic upgrade head`, with `KB_MIGRATION_DATABASE_URL` pointing at the
  owner. Write a new migration by hand in `migrations/versions/`; a test checks that the models and the
  migrations describe the same tables, and that every migration can be undone.
- **Act for one person:** `async with user_session(factory, user_id) as session:`. The id sets what the
  database lets that transaction see. It must come from the verified sign-in token, never from the request.
- **Tests** need a PostgreSQL with pgvector: `docker compose up -d db` in the repository root. Each run
  makes its own database and role and removes them. If none is running the tests fail; they never skip.
- `tools/filtered_recall.py` measures whether one person's searches still find the right passages
  (DESIGN.md D-50). Run it by hand; it takes about ten minutes.

## Settings

Read from `KB_` environment variables, or from `.env`. A missing or invalid one stops the server
and names it. See [.env.example](.env.example).

| Variable | Meaning |
| --- | --- |
| `KB_DATABASE_URL` | PostgreSQL address the server uses, signed in as `kb_app`. Required |
| `KB_MIGRATION_DATABASE_URL` | The table owner's address, for `alembic upgrade head`. Falls back to `KB_DATABASE_URL` |
| `KB_APP_ROLE` | Name of the server's role. Default `kb_app` |
| `KB_CORS_ORIGINS` | Web addresses allowed to call the API, comma-separated. No `*` |
| `KB_SUPABASE_URL` | The Supabase project address, `https://<project>.supabase.co`. Required. The API finds the token keys at `/auth/v1/.well-known/jwks.json` there |
| `KB_JWT_AUDIENCE` | Audience a token must carry. Default `authenticated` |
| `KB_VALKEY_URL` | Valkey address, for request counting. Required |
| `KB_RATE_LIMIT_PER_MINUTE` | Requests a person may make a minute. Default 60 |
| `KB_LOG_LEVEL` | `debug`, `info`, `warning` or `error` |

## Sign-in and who is calling

Every route except `/api/v1/health` needs `Authorization: Bearer <token>`. The token is a Supabase
access token; it is checked against the project's public keys (ES256 or RS256 only) and its issuer,
audience and expiry. Use these in new routes:

- `CurrentUser`: the signed-in person (`user_id`, `email`, `display_name`).
- `UserDb`: a database session for that person only (row-level security, see the database section).
  It also creates their profile on first use. Always use this alias. Writing `Depends(user_db)`
  yourself gives a different lifetime in which a failed save is reported after the person was told it
  worked.

The tests use locally made keys, so they need no Supabase account. They do need Valkey:
`docker compose up -d db cache`. Tests fail (never skip) without it. Set `KB_TEST_VALKEY_URL` if
yours is not on port 16379.

## Rules for new code

- Routers handle HTTP only, services hold the rules, repositories hold the SQL.
- Fail with `ApiError(status, code, message)`. The message is shown to people, so keep it friendly.
- Never log request bodies, tokens, queries or document text.
- A change to the API starts in `contracts/openapi.yaml`; see the project's `CLAUDE.md`.
