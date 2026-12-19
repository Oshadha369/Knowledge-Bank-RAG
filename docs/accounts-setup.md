# Accounts and where their values go

Hosting (decided 20 December 2026, free plans only): web app on **Vercel** Hobby, API and worker
on **your own computer** in Docker behind a free tunnel ([beta-hosting.md](beta-hosting.md)),
database and sign-in on **Supabase**, files on **Cloudflare R2**, models from **Google Gemini**.
Check each service's current free-tier terms before you rely on them.

**Never paste a secret into a file that is committed.** Two places hold values:

- **On your computer:** `apps/api/.env` and `apps/web/.env.local`. Both are git-ignored. Copy from
  the `.env.example` next to each.
- **On Vercel:** the *Environment Variables* page of the project (web values only). The API's
  secrets never leave `apps/api/.env` on your computer.

Only the three `NEXT_PUBLIC_` values below may reach the browser. Everything else is a secret.

## Supabase (database + sign-in)

| Where you find it | Put it in | Variable |
| --- | --- | --- |
| Project Settings > API: Project URL | `apps/api/.env` | `KB_SUPABASE_URL` |
| Same URL | `apps/web/.env.local`, and Vercel | `NEXT_PUBLIC_SUPABASE_URL` |
| Project Settings > API Keys: **publishable** key | `apps/web/.env.local`, and Vercel | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` |
| Database connection string, user `postgres` (direct or session mode, not transaction mode) | `apps/api/.env` only | `KB_MIGRATION_DATABASE_URL` |
| Same string, but user `kb_app` and its password (see below) | `apps/api/.env` | `KB_DATABASE_URL` |
| Secret / service key (optional: lets account deletion remove the login) | `apps/api/.env` only | `KB_SUPABASE_SERVICE_ROLE_KEY` |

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

All go in `apps/api/.env`. Also set the bucket's CORS rule to
allow your web address (the Vercel address and `http://localhost:3000`) for GET and PUT, and
a lifecycle rule that deletes `staging/` after one day.

## Google Gemini

Key from Google AI Studio. Put it in `apps/api/.env` as
`KB_GEMINI_API_KEY`, and switch `KB_EMBEDDING_PROVIDER=gemini` and `KB_ANSWER_PROVIDER=gemini`.
A free key lets Google use what is sent (DESIGN.md Q-04): use test files only until you decide.

## Sentry (error tracking)

Create a free account at sentry.io, then a project for **Python / FastAPI** (name it
`knowledge-bank-api`). Sentry shows a **DSN** (an address like `https://<key>@o123.ingest.sentry.io/456`).

| Where you find it | Put it in | Variable |
| --- | --- | --- |
| Project Settings > Client Keys (DSN) | `apps/api/.env` | `KB_SENTRY_DSN` |
| (your choice) | same places | `KB_SENTRY_ENVIRONMENT` = `development`, `staging` or `production` |

The server sends the error and where it happened, never who or what: no user, cookies, headers,
request body, query text, database values or variables; emails, tokens and keys inside an error
message are replaced (DESIGN.md D-64). A separate Sentry project for the web app comes later.

## Vercel (web app) and your own computer (API) - decided 20 December 2026

**No paid plan anywhere** (DESIGN.md D-65). The API, the worker and the queue store run on your
computer in Docker and reach the internet through a free tunnel: see [beta-hosting.md](beta-hosting.md).
Only the web app is hosted, on **Vercel Hobby** (free; for non-commercial use only, which fits a
personal project). Nothing deploys until you say so: `apps/web/vercel.json` has
`"git": {"deploymentEnabled": false}`, so pushes do not build.

### Vercel
1. Sign up at vercel.com with GitHub. **Add New > Project**, pick the repository.
2. **Root Directory:** `apps/web`. Keep "Include source files outside of the Root Directory"
   on, because the web app uses the shared `packages/`. Framework: Next.js.
3. **Environment Variables** (set them before the first deploy; `NEXT_PUBLIC_` values are baked in
   when the page is built, so changing one later needs a new deploy):
   - `NEXT_PUBLIC_API_MODE` = `real`
   - `NEXT_PUBLIC_API_BASE_URL` = `<tunnel address>/api/v1`
   - `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (as in `apps/web/.env.local`)
4. Importing may still try one first deploy; if it does, that is fine, but tell me.
5. Copy the project address, like `https://knowledge-bank-xxxx.vercel.app`, and finish with
   step 5 of [beta-hosting.md](beta-hosting.md): CORS in `apps/api/.env`, Supabase URL
   configuration, R2 CORS.

Nothing here is created for you. When the project exists, tell me its address (not secret values)
and I will check it from outside: health, CORS, sign-in, an upload.
