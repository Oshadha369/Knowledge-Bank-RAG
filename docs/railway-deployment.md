# Moving the backend to Railway (prepared, not done)

This page says how the API and worker can move from your own computer to
[Railway](https://railway.com) later, with the web app staying on Vercel. **Nothing here has been
deployed or tested on Railway.** It was written from Railway's public documentation on
20 December 2026; check the current pages before you start.

## Cost warning

Railway is not free. Its pricing page describes a 30-day trial with $5 of credit (each service
capped at 1 GB of memory), then a Hobby plan at $5 a month that also counts as $5 of usage, with
anything above billed. The worker is limited to 2 GB in `compose.beta.yaml`, so the trial's cap is
too small for it. Using Railway breaks the owner's "no paid plan" rule (D-65), so it needs the
owner's decision first.

## What was changed in the repository to be ready

| Change | Why |
| --- | --- |
| `apps/api/Dockerfile` listens on `$PORT` when the host sets it, otherwise 8000; its health check follows the same port | Railway tells the app which port to use. Local Docker and `compose.beta.yaml` are unchanged (port 8000) |
| `apps/api/Dockerfile.worker` | Railway builds the last stage of one Dockerfile and has no documented way to choose another stage, so the worker has its own file. Keep it in step with the `base` and `worker` stages of `Dockerfile` |

Checked locally: the API image answers `/api/v1/health` with `PORT=9000` and with no `PORT`; the
worker image builds and has LibreOffice. No other code needed to change: every setting is already
an environment variable, the app is stateless, files go to R2, and the database is Supabase.

## Services to create in one Railway project

All from the same GitHub repository, with **Root Directory** `apps/api` (so the build context
holds `pyproject.toml`, `uv.lock`, `src`, `migrations`).

| Service | Source | Settings |
| --- | --- | --- |
| `api` | Dockerfile `Dockerfile` | Public domain on. Health check path `/api/v1/health`. Variables below |
| `worker` | Dockerfile `Dockerfile.worker` (set the variable `RAILWAY_DOCKERFILE_PATH=Dockerfile.worker`) | No domain. At least 2 GB memory (the worker opens documents and runs LibreOffice) |
| `cache` | Image `valkey/valkey:8`, or Railway's Redis template (same protocol) | A volume for its data. Start command `valkey-server --appendonly yes --maxmemory-policy noeviction` (a queue must not lose or evict jobs). Private network only, no public domain |

I did not add a `railway.json`: Railway's documentation now calls config files deprecated in favour
of its infrastructure-as-code format, so set these in the dashboard until you have checked the
current way.

## Variables

Put the same `KB_` values as `apps/api/.env` (see `apps/api/.env.example`) into the **api** and
**worker** services, with these differences:

| Variable | Value on Railway |
| --- | --- |
| `KB_VALKEY_URL` | The cache's private address, as a Railway reference variable (for example `valkey://${{cache.RAILWAYPRIVATE_DOMAIN}}:6379/0`; check the exact variable name in the dashboard) |
| `KB_CORS_ORIGINS` | Your Vercel address (no trailing slash) |
| `KB_API_DOCS` | `false` |
| `FORWARDED_ALLOW_IPS` | `*`, so the per-address limit sees the visitor's address from the proxy header. Only safe because the service is reached through Railway's proxy or its private network; do not set it if you expose the port some other way |
| `PORT` | Leave unset; Railway sets it |
| `KB_DATABASE_URL` | The `kb_app` login, as now |

**Migrations:** keep running `alembic upgrade head` from your own computer with
`KB_MIGRATION_DATABASE_URL`. Do not give that owner login to the API or the worker on Railway. The
API image contains Alembic, so a one-off Railway command is possible later, but then the owner
login would have to live in the service's variables; avoid that unless you accept it.

Then in Vercel set `NEXT_PUBLIC_API_BASE_URL` to `https://<your railway domain>/api/v1` and
redeploy, and add the Vercel address to Supabase and R2 as in [beta-hosting.md](beta-hosting.md)
step 5. The Railway domain is stable, which removes the tunnel.

## To verify when you do it (not checked)

1. Railway sets `PORT` for the service and routes to it (its documentation says so; confirm).
2. Chat answers stream (Server-Sent Events) through Railway's proxy and are not cut off. Ask a
   question and watch the answer arrive in pieces.
3. The private address of the cache works from `api` and `worker`.
4. A book uploaded from the browser reaches R2 and is read by the worker within a minute.
5. The per-address request limit counts visitors, not the proxy: send requests from two networks.
6. Backups: the scheduled backup script (`scripts/backup-scheduled.ps1`) still runs from your PC
   against Supabase; nothing on Railway holds data except the queue.
