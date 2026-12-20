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
| `KB_STORAGE_BUCKET`, `KB_STORAGE_ACCESS_KEY_ID`, `KB_STORAGE_SECRET_ACCESS_KEY` | The private bucket for uploaded files and its access key. Required |
| `KB_STORAGE_ENDPOINT` | The storage service address (R2: `https://<account>.r2.cloudflarestorage.com`). Empty means Amazon S3 |
| `KB_STORAGE_PUBLIC_ENDPOINT` | The address browsers use, if it differs from the server's (Docker only) |
| `KB_STORAGE_REGION` | `auto` for R2. Default `auto` |
| `KB_MAX_FILE_BYTES`, `KB_STORAGE_QUOTA_BYTES` | Largest file (default 50 MB) and most storage per person (default 1 GB) |
| `KB_UPLOAD_URL_SECONDS`, `KB_VIEW_URL_SECONDS` | How long an upload link (default 600) and a view or download link (default 300) work |
| `KB_MAX_PAGES`, `KB_MAX_TEXT_CHARS` | Most pages (default 1000) and characters of text (default 5,000,000) a book may have; a bigger one fails with a plain message |
| `KB_CONVERT_TIMEOUT_SECONDS`, `KB_JOB_TIMEOUT_SECONDS` | Seconds LibreOffice may take on one file (default 120) and a whole reading job may take (default 300) |
| `KB_SOFFICE_PATH` | Where LibreOffice is. Default `soffice`; only the worker image has it |
| `KB_EMBEDDING_PROVIDER` | `fake` (a stand-in with no meanings, for development and tests) or `gemini`. Required: there is no default, so a real site never runs on the stand-in by accident |
| `KB_GEMINI_API_KEY`, `KB_EMBEDDING_MODEL` | The Gemini key (required for `gemini`, never committed) and the model, default `gemini-embedding-2` |
| `KB_EMBEDDING_BATCH_SIZE`, `KB_EMBEDDING_CONCURRENCY`, `KB_EMBEDDING_RETRIES`, `KB_EMBEDDING_TIMEOUT_SECONDS` | Passages per round (20), requests at once (4), times a busy model is waited for (4), seconds for one answer (30) |
| `KB_ANSWER_PROVIDER` | `fake` (copies a sentence out of the best passage; development and tests only) or `gemini`. Required, no default |
| `KB_ANSWER_MODEL`, `KB_ANSWER_TIMEOUT_SECONDS` | The answering model (default `gemini-3.5-flash-lite`) and seconds to wait for it (60) |
| `KB_RETRIEVAL_CANDIDATES`, `KB_RETRIEVAL_PASSAGES` | Passages each search finds (30) and passages sent to the model (10) |
| `KB_DAILY_QUESTION_LIMIT` | Questions one person may ask a day, UTC (default 100). Writing an answer again counts |
| `KB_SUPABASE_SERVICE_ROLE_KEY` | Optional secret. With it, deleting an account also removes the person's Supabase login; without it the login stays. Never commit it |
| `KB_API_DOCS` | `true` (default) serves the interactive pages at `/docs` and `/openapi.json`; set `false` in production |
| `KB_SENTRY_DSN` | Sentry project address. Empty (default): error tracking is off and nothing is sent. Secret |
| `KB_SENTRY_ENVIRONMENT` | Name shown in Sentry, like `staging` or `production`. Default `development` |
| `KB_SENTRY_RELEASE` | Optional version label, like a commit id |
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

## Shelves, books and files

`/api/v1/shelves`, `/shelves/{id}/documents`, `/search` and `/documents/...` follow
`contracts/openapi.yaml`; a test compares the two. Uploading is three steps: ask for an upload
link (`POST /documents/upload-url`), send the file straight to the storage service with the
headers returned, then call `POST /documents/{id}/complete`. The browser never sends a file to this
server. The server checks the stored file's size and first bytes against what was declared, and a
person's space is reserved when the link is made and given back when the book is deleted.

Deleting a book or shelf removes the files first, then the rows, so a storage failure leaves
everything in place and trying again finishes the job.

## Reading books (the worker)

After `complete`, the API queues a job (RQ on Valkey) and the worker, a separate process, reads the
book: a PDF directly with `pypdfium2`; Word, Excel, PowerPoint, text and Markdown are first turned
into a PDF by LibreOffice, kept as `view.pdf` next to the original. The text is cut into passages
that never cross a page, so a citation's page is right. A book that cannot be read (damaged, a scan,
too big, too slow) fails with a plain reason and keeps its original. The code is in
`src/kb_api/ingestion/`; `pipeline.py` is the place to start.

- Start it with `docker compose up --build` (service `worker`) or, with LibreOffice installed,
  `python -m kb_api.ingestion.worker`. The API image does not contain LibreOffice.
- The tests for the real LibreOffice are marked `libreoffice` and skipped by default. Run them in
  the worker image: `docker compose run --rm worker-test`. The shell-script stand-ins for LibreOffice
  in `tests/ingestion/test_convert.py` need Linux and run there too.
- A book is `ready` only after every passage has its vector (`embedding.py`), so ready means
  searchable. If the model is busy, the worker waits and tries again; a retry skips what is done.
- After changing the model, run `PYTHONPATH=src python -m uv run python -m kb_api.ingestion.reembed`
  in `apps/api` (add `--dry-run` to count first). It queues each book with older vectors; the old vectors stay until the new ones are saved.
  It needs `KB_MIGRATION_DATABASE_URL`, a role that can see every person's books (Supabase's
  `postgres` role can).

`docker compose up` also starts SeaweedFS as a local stand-in for R2, and a one-off container that
makes its bucket. The tests do not use it: they keep files in memory.

The tests use locally made keys, so they need no Supabase account. They do need Valkey:
`docker compose up -d db cache`. Tests fail (never skip) without it. Set `KB_TEST_VALKEY_URL` if
yours is not on port 16379.

## Measuring answer quality with the real models

`tests/rag/test_real_models.py` runs the real pipeline (Gemini embeddings and answers) on three
public-domain books and prints the share of questions answered with the right page cited, and where
the right page ranks for meaning search, word search and both. It is off by default (marker
`real_models`) because it spends the Gemini quota (about 6 minutes; on the free tier it can hit the
per-minute limit) and needs the books from `spikes/be-0/README.md`. Results and what they mean:
[DESIGN.md](../../DESIGN.md) D-68.

```bash
KB_REAL_EVAL_DATA=<folder with the three PDFs> KB_GEMINI_API_KEY=... \
KB_REAL_EVAL_OUT=<a json file outside the repository> \
python -m uv run pytest tests/rag/test_real_models.py -m real_models -s
```

Use only public-domain files: on Google's free tier what is sent may be used to improve its products.

## Rules for new code

- Routers handle HTTP only, services hold the rules, repositories hold the SQL.
- Fail with `ApiError(status, code, message)`. The message is shown to people, so keep it friendly.
- Never log request bodies, tokens, queries or document text.
- A change to the API starts in `contracts/openapi.yaml`; see the project's `CLAUDE.md`.
