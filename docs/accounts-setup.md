# Accounts and where their values go

Hosting (decided 19 December 2026): web app on **Vercel**, API and worker on **Render**,
database and sign-in on **Supabase**, files on **Cloudflare R2**, models from **Google Gemini**.
Check each service's current free-tier terms before you rely on them.

**Never paste a secret into a file that is committed.** Two places hold values:

- **On your computer:** `apps/api/.env` and `apps/web/.env.local`. Both are git-ignored. Copy from
  the `.env.example` next to each.
- **On the hosts:** the *Environment* page of the Render service (API and worker) and of the Vercel
  project (web). Do not use a file there.

Only the three `NEXT_PUBLIC_` values below may reach the browser. Everything else is a secret.

## Supabase (database + sign-in)

| Where you find it | Put it in | Variable |
| --- | --- | --- |
| Project Settings > API: Project URL | `apps/api/.env`, and Render (API, worker) | `KB_SUPABASE_URL` |
| Same URL | `apps/web/.env.local`, and Vercel | `NEXT_PUBLIC_SUPABASE_URL` |
| Project Settings > API Keys: **publishable** key | `apps/web/.env.local`, and Vercel | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` |
| Database connection string, user `postgres` (direct or session mode, not transaction mode) | `apps/api/.env` only, and Render when you run migrations | `KB_MIGRATION_DATABASE_URL` |
| Same string, but user `kb_app` and its password (see below) | `apps/api/.env`, and Render (API, worker) | `KB_DATABASE_URL` |
| Secret / service key (optional: lets account deletion remove the login) | Render only | `KB_SUPABASE_SERVICE_ROLE_KEY` |

Before the first migration, in the Supabase SQL editor: `CREATE EXTENSION IF NOT EXISTS vector;`
and create the application role with a long random password (never reuse the owner's):

```sql
CREATE ROLE kb_app LOGIN PASSWORD '<new random password>'
  NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
```

Then run `alembic upgrade head` as the owner (`KB_MIGRATION_DATABASE_URL`). The server must
never sign in as `postgres`. Whether Supabase's pooled (transaction-mode) address works with this
server is **not verified**; use the direct or session-mode address.

## Cloudflare R2 (files)

Create one private bucket, then an API token limited to it with read and write rights.

| Where you find it | Variable |
| --- | --- |
| Bucket name | `KB_STORAGE_BUCKET` |
| R2 > Manage API tokens: Access Key ID | `KB_STORAGE_ACCESS_KEY_ID` |
| Same page: Secret Access Key (shown once) | `KB_STORAGE_SECRET_ACCESS_KEY` |
| S3 API address `https://<account id>.r2.cloudflarestorage.com` | `KB_STORAGE_ENDPOINT` |
| (leave) | `KB_STORAGE_REGION=auto` |

All go in `apps/api/.env` and on Render (API **and** worker). Also set the bucket's CORS rule to
allow your web address (the Vercel address and `http://localhost:3000`) for GET and PUT, and
a lifecycle rule that deletes `staging/` after one day.

## Google Gemini

Key from Google AI Studio. Put it in `apps/api/.env` and on Render (API **and** worker) as
`KB_GEMINI_API_KEY`, and switch `KB_EMBEDDING_PROVIDER=gemini` and `KB_ANSWER_PROVIDER=gemini`.
A free key lets Google use what is sent (DESIGN.md Q-04): use test files only until you decide.

## Render and Vercel

- **Render:** API as a web service and the worker as a background worker, both from
  `apps/api/Dockerfile` (the worker from its own image target: see `compose.yaml`), plus a
  Valkey/Redis-compatible instance for `KB_VALKEY_URL`. Set `KB_CORS_ORIGINS` to the Vercel
  address and `KB_API_DOCS=false`.
- **Vercel:** project root `apps/web`; `NEXT_PUBLIC_API_MODE=real`,
  `NEXT_PUBLIC_API_BASE_URL=<the Render API address>/api/v1`, plus the two Supabase values above.

Nothing here is created for you, and nothing is deployed until you say so (DESIGN.md D-19).
After you have set the values locally, tell me and I will run the stack against the real services
step by step.
