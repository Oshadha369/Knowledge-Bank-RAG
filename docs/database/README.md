# Database

PostgreSQL 16 or newer with the `vector` (pgvector) extension; in production a Supabase project
(Singapore region for the owner's beta). Access is through SQLAlchemy 2 (async, `asyncpg`) and
Alembic migrations. **The migrations are the schema's source of truth**: this page describes them,
it does not replace them. Never edit a migration that has been applied anywhere; add a new one.

- Models: [`apps/api/src/kb_api/db/models.py`](../../apps/api/src/kb_api/db/models.py)
- Migrations: [`apps/api/migrations/versions/`](../../apps/api/migrations/versions/)
- Related: [RAG pipeline, section H](../rag-pipeline/rag-pipeline.md#h-database-and-storage) ·
  [runbook, section 4](../runbook.md) (backups) · [administrator guide](../administrator-guide/administrator-guide.md)

## Entity relationship diagram

```mermaid
erDiagram
    profiles ||--o{ shelves : owns
    profiles ||--o{ documents : owns
    profiles ||--o{ chats : owns
    profiles ||--o{ notes : owns
    profiles ||--o{ usage_events : "counted in"
    shelves ||--o{ documents : holds
    documents ||--o{ document_chunks : "cut into"
    documents ||--o{ ingestion_jobs : "processed by"
    documents ||--o{ highlights : has
    documents ||--o{ bookmarks : has
    documents ||--o{ notes : "may have"
    documents ||--o| reading_states : "remembers"
    documents ||--o{ message_mentions : "mentioned in"
    chats ||--o{ messages : contains
    messages ||--o{ message_mentions : mentions

    profiles {
        uuid id PK "same as the Supabase user id"
        text display_name
        bigint storage_used_bytes
        timestamptz created_at
    }
    shelves {
        uuid id PK
        uuid user_id FK
        text name "1-80 chars, unique per person ignoring case"
        text color
        text icon
        int position
    }
    documents {
        uuid id PK
        uuid user_id FK
        uuid shelf_id FK
        text name
        text original_filename
        text mime_type
        bigint size_bytes
        text storage_key "original file in the file store"
        text pdf_storage_key "PDF the viewer shows"
        int page_count
        enum status "uploading, processing, ready, failed"
        text error_message
    }
    document_chunks {
        uuid id PK
        uuid user_id FK
        uuid document_id FK
        int chunk_index
        text content
        int page_start
        int page_end
        text section_title "not filled"
        vector_768 embedding
        text embedding_model
        tsvector tsv "generated, english"
    }
    ingestion_jobs {
        uuid id PK
        uuid document_id FK
        enum status "queued, running, succeeded, failed"
        smallint attempts "0 to 3"
        text error
    }
    highlights {
        uuid id PK
        uuid user_id FK
        uuid document_id FK
        int page
        jsonb rects "fractions of the page"
        text color
        text text_excerpt
        text note
    }
    bookmarks {
        uuid id PK
        uuid document_id FK
        int page "one per page"
        text label
    }
    notes {
        uuid id PK
        uuid document_id FK "null = whole library"
        text title
        text content "1-20000 chars"
    }
    reading_states {
        uuid document_id PK
        int last_page
        float zoom "0.25 to 5"
        enum zoom_mode "fit_width, custom"
    }
    chats {
        uuid id PK
        uuid user_id FK
        text title
    }
    messages {
        uuid id PK
        uuid chat_id FK
        enum role "user, assistant"
        text content
        jsonb citations
        bool incomplete
        int tokens_in
        int tokens_out
    }
    message_mentions {
        uuid message_id PK
        uuid document_id PK
    }
    usage_events {
        uuid id PK
        uuid user_id FK
        enum kind "chat, embed, upload"
    }
    deleted_accounts {
        uuid user_id PK
        timestamptz deleted_at
    }
```

`deleted_accounts` has no foreign key on purpose: it remembers, for an hour, that a person deleted
their account, so a still-valid sign-in token cannot quietly create a new empty profile (migration 0004).

## Constraints and indexes (selected)

| Table | Rule |
| --- | --- |
| every owned table | `user_id` references `profiles(id)` and cascades on delete: deleting a profile deletes everything the person owns |
| shelves | unique `(user_id, lower(name))`; name 1 to 80 characters; position ≥ 0; unique `(id, user_id)` |
| documents | `(shelf_id, user_id)` references `shelves(id, user_id)` so a book can only sit on its owner's shelf; name 1 to 200; size > 0; index on `(shelf_id, created_at desc)` and `(user_id, created_at desc)` |
| document_chunks | unique `(document_id, chunk_index)`; page range valid; vector and model both set or both empty; **HNSW** index on `embedding` (`vector_cosine_ops`); **GIN** index on `tsv`; index on `user_id` |
| highlights, bookmarks, notes, reading_states | composite foreign key to `documents(id, user_id)`; bookmarks unique `(document_id, page)`; pages ≥ 1 |
| ingestion_jobs | attempts between 0 and 3 |
| profiles | `storage_used_bytes ≥ 0` |

The composite keys mean a row can never point at another person's book, even by mistake.

## Row-level security

Every table has **row-level security enabled and forced** (migration 0001): even the table owner
obeys the policies. A policy lets a row through only when its `user_id` (or `profiles.id`) equals
`app_user_id()`, which reads the setting `app.user_id`. The server sets it at the start of every
transaction from the verified token. When it is not set, every policy matches nothing.
`messages`, `message_mentions` and `ingestion_jobs` have no `user_id` of their own; their policies
check the parent chat or document.

The server signs in as the limited role **`kb_app`**: not a superuser, no `BYPASSRLS`, rights to
read and write rows only, and a 60-second limit on idle transactions (migration 0003). **Never
point the server at the owner (`postgres`) login.** Tests that prove isolation: `tests/db/test_security.py`.

## Migrations

| Order | Revision | What it does |
| --- | --- | --- |
| 1 | `0001` | Extension `vector`, enum types, all tables, indexes, row-level security, the `kb_app` role and its rights |
| 2 | `0002` | Passages can be saved before their vectors (vector and model set together or not at all) |
| 3 | `0003` | The application role ends a transaction idle for 60 seconds |
| 4 | `0004` | `deleted_accounts` (one-hour memory of deleted accounts) |

Prerequisites: a PostgreSQL with pgvector available; permission to `CREATE EXTENSION vector`; a
login that owns the tables (`KB_MIGRATION_DATABASE_URL`, not the application login). On Supabase,
create the `kb_app` login first ([accounts-setup.md](../accounts-setup.md)).

```bash
cd apps/api
python -m uv sync
# KB_MIGRATION_DATABASE_URL must be set (see apps/api/.env.example)
python -m uv run alembic upgrade head      # bring the schema up to date
python -m uv run alembic current           # which revision is applied
python -m uv run alembic downgrade -1      # one step back: READ the migration's docstring first,
                                           # a downgrade can delete data only the new schema holds
```

Reproducibility is tested: `tests/db/test_migrations.py` applies every migration to an empty
database, compares the result with the models, and runs the downgrades.

## Local database

```bash
docker compose up -d db cache      # PostgreSQL 16 + pgvector on 127.0.0.1:15432, Valkey on 16379
```

`docker/postgres/init-roles.sh` creates the application login for the local database
(passwords there are for one machine only). The tests create and drop their own databases.

## Seed data

**None.** The database starts empty; a profile is created the first time a signed-in person calls
the API. The web app's sample library (Biology, Economics and so on) exists only in the browser
mock (`apps/web/src/mocks/`) for development and tests.

## Backup and restore

| Script | Purpose |
| --- | --- |
| [`scripts/backup-db.sh`](../../scripts/backup-db.sh) | One `pg_dump` (custom format, `public` schema only) of a database; needs a login that can read every row past row-level security; refuses a folder inside a git repository |
| [`scripts/backup-scheduled.ps1`](../../scripts/backup-scheduled.ps1) | Windows: runs the dump in Docker, locks it with a passphrase (AES-256-GCM), keeps 14 days (never fewer than the newest 3). Settings template: [`docs/backup-settings.example`](../backup-settings.example) |
| [`scripts/restore-db.sh`](../../scripts/restore-db.sh) | Restores into an **empty** database (refuses one with tables), creates the extension, gives `kb_app` its rights back |
| [`scripts/restore-drill.sh`](../../scripts/restore-drill.sh) | Proves backup and restore on the local stack: backs up, restores into a scratch database, compares row counts of every table |

Order for a real restore: create an empty database → create the `kb_app` role (no superuser, no
`BYPASSRLS`) → `restore-db.sh <file>` → `alembic upgrade head` (to bring an older backup forward)
→ the checks in [runbook section 3](../runbook.md). Not covered by these scripts: the file bucket
and Supabase's own `auth` data. Details, scheduling and the passphrase warning:
[runbook section 4](../runbook.md). Backup files hold personal data: keep them private.

## Things to know

- **No credentials are in this repository.** Connection strings belong in `apps/api/.env`
  (git-ignored); the template is [`.env.example`](../../apps/api/.env.example).
- The free Supabase plan pauses an idle project after about a week and has no backups of its own.
- Switching the embedding model means re-embedding every book; see the RAG pipeline document.
