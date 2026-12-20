# Knowledge Bank: Administrator Guide

This guide is for the person who runs Knowledge Bank: installs it, keeps it running, looks after
people's data and answers when something breaks. It assumes you are comfortable with a terminal
and with Docker. For day-to-day use of the app, see the [User Manual](../user-manual/user-manual.md).

## How to read this guide

Knowledge Bank has **no admin dashboard** (out of scope for version 1). Everything below is done
with command-line tools, the hosting dashboards and the database. Each section is marked:

- **Implemented**: the repository contains the code or script, and it has been run.
- **External**: a procedure on someone else's service (Supabase, Cloudflare, Vercel, Sentry,
  Google). The steps are the intended ones; they have **not** been verified against a real
  production deployment, because none exists yet.

## 1. Responsibilities

| Duty | How often | Section |
| --- | --- | --- |
| Check the service is up and the queue is moving | Weekly | [6](#6-monitoring-and-troubleshooting) |
| Look at backup logs and the newest backup's date | Weekly | [8](#8-backup-and-restore) |
| Update dependencies and run the scanners | Monthly | [9](#9-maintenance) |
| Restore drill | Quarterly | [8](#8-backup-and-restore) |
| Rotate secrets, review who has access | Quarterly | [10](#10-security-best-practices) |
| Answer account-deletion and data-export questions | On request | [3](#3-user-management) |
| Finish the [go-live checklist](../go-live-checklist.md) | Once, before real people use it | [11](#11-before-real-people-use-it) |

## 2. What runs where

| Part | What it is | Holds data? |
| --- | --- | --- |
| Web app | Next.js, on Vercel (free Hobby plan) | No |
| API | FastAPI, signs in to the database as the limited role `kb_app` | No (counters in Valkey) |
| Worker | RQ worker; reads books, runs LibreOffice, makes embeddings | No |
| Database | PostgreSQL 16 + pgvector (Supabase free plan in the beta) | **Yes: everything people store** |
| Valkey | Request counters and the job queue | Disposable |
| File store | Private Cloudflare R2 bucket | **Yes: people's original files** |
| Sign-in | Supabase Auth | Yes: logins |
| Models | Google Gemini (free key, test files only) | No |
| Error reports | Sentry (EU) | Scrubbed error events |

Hosting for the beta (DESIGN.md D-65): the API, worker and Valkey run on the owner's PC in Docker
(`compose.beta.yaml`) behind a free tunnel. Setup steps are in [beta-hosting.md](../beta-hosting.md)
and the account steps in [accounts-setup.md](../accounts-setup.md). The architecture is described
in the [technical documentation](../technical-documentation/architecture.md).

**Cost rule.** The owner uses free tiers only. The Gemini free key is kept for personal use
(D-69); other people's files should not go through it.

## 3. User management

**Implemented** (self-service) and **External** (Supabase dashboard).

There is no admin role. People manage their own accounts.

| Task | How |
| --- | --- |
| Create an account | The person signs up in the app. Supabase Auth sends the confirmation email (**External**: configure the email settings and redirect URLs in Supabase; see accounts-setup.md) |
| Reset a password | The person uses "Forgot password" on the sign-in page. Supabase sends the link |
| Sign out | The sign-out button. A token stays valid until it expires (about an hour) |
| Download all a person's data | The person uses **Download my data** on the Account page (built in memory, so a very large library makes a large answer) |
| Delete an account | The person uses **Delete my account** on the Account page. The API deletes their rows, their files and their Supabase login. For an hour afterwards the API refuses the old token with `account_deleted` |
| Delete an account that failed half-way | The API answers 503 `account_deletion_incomplete` when the Supabase call fails after the data went. The person retries; check `KB_SUPABASE_SERVICE_ROLE_KEY` |
| Look at who has accounts | Supabase dashboard → Authentication → Users (**External**) |
| Block someone | Supabase dashboard → Authentication → Users → ban or delete the user (**External**) |

**Limits per person** (set by `KB_` environment variables, see [section 5](#5-configuration)):
50 MB per file, 1 GB total, 1000 pages per book, 5,000,000 characters per book, 100 questions per
day, and a per-minute request limit.

Deleted accounts stay in older backups until those expire. Say so in the privacy policy
([draft](../privacy-policy-DRAFT.md)).

## 4. Authentication and access

**Implemented.**

- The web app signs people in with Supabase Auth. The API checks the Supabase JWT on every request
  and never trusts the browser's claim of who someone is.
- The API sets `app.user_id` on every database transaction. **Row-level security is forced** on
  every table, so one person's rows cannot be read by another even if a query is wrong.
- The API must connect as `kb_app`, never as the table owner or a superuser (they skip
  row-level security). Migrations run as the owner with `KB_MIGRATION_DATABASE_URL`.
- Files live in a private bucket and are reached only through short-lived presigned links the API
  issues after checking ownership.
- Nobody is an administrator inside the app. Operators reach data only through the database login
  and the bucket keys, so guard those ([section 10](#10-security-best-practices)).

## 5. Configuration

**Implemented.** Every API setting is a `KB_` environment variable, listed in
[apps/api/README.md](../../apps/api/README.md) and [apps/api/.env.example](../../apps/api/.env.example).
The server refuses to start with a missing or invalid value and names it. The web app's settings
are in [apps/web/.env.example](../../apps/web/.env.example).

| Group | Examples | Notes |
| --- | --- | --- |
| Database | `KB_DATABASE_URL` (as `kb_app`), `KB_MIGRATION_DATABASE_URL` (owner) | Never the same login |
| Storage | `KB_STORAGE_ENDPOINT`, `KB_STORAGE_BUCKET`, access keys | R2 or the local file store in Docker |
| Sign-in | `KB_SUPABASE_URL`, `KB_SUPABASE_SERVICE_ROLE_KEY` | The service-role key is a secret |
| Models | `KB_EMBEDDING_PROVIDER`, `KB_ANSWER_PROVIDER`, `KB_GEMINI_API_KEY` | `gemini` in production; `fake` is for development and tests |
| Limits | `KB_RATE_LIMIT_PER_MINUTE`, size, page and character limits | Raise only for a reason |
| Queue and counters | Valkey URL | Losing Valkey delays jobs and resets limits; it loses no data |
| Errors | `KB_SENTRY_DSN` | Events are scrubbed (D-64) |

Rules:

- Secrets live only in the host's secret store or in local, git-ignored `.env` files. Never in the
  repository, in logs, or in `NEXT_PUBLIC_` variables.
- Rotate a secret by changing it in the secret store and restarting the processes that use it.
  If a secret may have leaked, rotate first and investigate second.
- Changing the embedding model changes the vectors. Books embedded by another model must be
  re-embedded ([section 9](#9-maintenance)).

## 6. Monitoring and troubleshooting

**Implemented** (health check, request ids, logs, Sentry hooks) and **External** (dashboards).

- `GET /api/v1/health` answers whether the API is up.
- Every error answer carries a `request_id` and the `X-Request-ID` header. Every request is logged
  with the same id. Logs hold the exception name and place, never request bodies.
- Sentry (if its DSN is set) receives scrubbed error events. Whether a real event's privacy view
  is clean is **not yet checked** (open item V-2: look at one event after the first deployment).
- Watch weekly: error rate, queue length, storage used, database size.

| Sign | Likely cause | What to do |
| --- | --- | --- |
| Everyone gets 401 | Supabase keys wrong or unreachable; server clock far off | Check API logs for the auth warning; check the clock |
| Everyone gets 429 | A flood or a client loop. A Valkey outage is **not** the cause: counters then let requests through | Find the pattern by `request_id`; raise `KB_RATE_LIMIT_PER_MINUTE` only if legitimate |
| Books stay "processing" | Worker not running or Valkey down | Start the worker; a failed book shows "Try again" and `POST /documents/{id}/retry` re-queues it |
| Books fail with a plain reason | Unreadable file, scan with no text (no OCR), over the page or character limit | Expected; the original is kept |
| Chat answers "busy" or fail | Gemini limit or outage | Check the Google console. Free keys hit a quota (HTTP 429), especially for embeddings; wait for it to reset |
| 503 `storage_unavailable` | File store unreachable or wrong keys | Check bucket, keys, `KB_STORAGE_ENDPOINT` |
| 500 | A bug | Find the `request_id` from the person's report; read the log |
| Database slow or full | Many passages and vectors | Check table sizes; the vector index is HNSW (D-50) |
| Chat says "AI allowance for today is used up", or books fail with the same reason | The free Gemini key's **daily** limit (for example 1,000 embedding requests a day) is used up. Each passage of a book and each question costs one request | Open **AI usage** (below). Wait for the reset; failed books continue where they stopped with "Try again". Do not re-upload |
| Tunnel address changed | Quick tunnels get a new address on every start | Update the API address in the web app's settings and redeploy, or use a stable free tunnel ([beta-hosting.md](../beta-hosting.md)) |

**The AI usage page** (`GET /api/v1/model-status`, any signed-in person) shows, per model: its
status, how many requests the app made that Google accepted today, the daily limit size **as Google
last reported it**, and the reset time. Google gives no remaining-quota figure for a key, so:

- The percentage appears only after Google has reported a limit size (the first time a limit is
  hit), and it is the app's own count against it. Requests made elsewhere with the same key (for
  example the evaluation scripts) are not counted, and Google counts per **project**, not per key.
  When Google says the allowance is used up, the page shows 0% whatever the count says.
- The numbers live in Valkey (`kb:usage:<model>:*`), shared by the API and the worker. If Valkey is
  down the page shows "not available", never zero. Flushing Valkey resets the counts.
- A used-up **daily** limit is not retried: books end at once with a plain reason (their passages are
  kept) and chat shows the `ai_limit_reached` message; a short per-minute limit still waits and retries.

More detail is in the [runbook](../runbook.md), section 5.

## 7. Document and storage management

**Implemented.**

- A person uploads a file; the API stores the original in the bucket under a generated name,
  creates a `documents` row with status `processing`, and queues a job. The worker converts it
  (LibreOffice for Office, text and Markdown files), extracts text page by page, cuts it into
  passages (about 3000 characters, 400 overlap), embeds them and marks the book `ready`.
  See [rag-pipeline.md](../rag-pipeline/rag-pipeline.md).
- Supported: PDF, DOCX, XLSX, PPTX, TXT, MD, up to 50 MB. Scanned PDFs with no text are refused
  (no OCR).
- Deleting a book removes its rows, passages, highlights, notes, bookmarks and its file.
- Upload leftovers sit under the `staging/` prefix of the bucket. Add a lifecycle rule that
  expires `staging/` after one day (**External**: R2 dashboard).
- Turn on versioning or replication for the bucket if you want file backups (**External**; not
  covered by the database backup script).
- Free-tier sizes: Supabase 500 MB database, R2 10 GB. Check usage monthly.

## 8. Backup and restore

**Implemented** (scripts, run and tested locally) and **External** (the real Supabase project).

Two things hold people's data: the **database** and the **file bucket**. Sign-in data (the
Supabase `auth` schema) is Supabase's to back up; the free plan has no backups of its own.

| Script | What it does |
| --- | --- |
| `scripts/backup-db.sh` | Compressed `pg_dump` of the `public` schema |
| `scripts/restore-db.sh` | Restores into an **empty** database; refuses one that already has tables |
| `scripts/restore-drill.sh` | Backs up, restores into a scratch database, compares every table's row count, checks the app role can read each table, deletes the copy. Local stack only |
| `scripts/backup-scheduled.ps1` | Windows: `pg_dump` in a throw-away Docker container, lock the dump with a passphrase (AES-256-GCM), delete the plain file, delete backups older than 14 days (the newest 3 stay). Settings from a file outside the repository ([example](../backup-settings.example)) |

Key points (full steps in the [runbook](../runbook.md), section 4):

1. The backup login must read every row ignoring row-level security (a superuser or a login with
   `BYPASSRLS`). The table owner is not enough. **Not verified** for Supabase's `postgres` role:
   check it on the real project.
2. Pass the connection as `PGHOST`, `PGPORT`, `PGUSER`, `PGDATABASE`, `PGPASSWORD`, never as a URL
   on the command line.
3. Keep the backup folder outside the repository (the scripts refuse a folder inside one) and on
   a different device from the database.
4. **Write the backup passphrase down somewhere safe.** If it is lost, every backup is unreadable.
5. Schedule the task, then look at `backup.log` weekly: nothing tells you if the task stops.
6. After a real restore: run `alembic upgrade head` as the owner, then upload a small book, wait
   for "ready", ask a question and delete it.
7. Books whose passages came from another model show up in the re-embedding dry run
   ([section 9](#9-maintenance)). The queue starts empty after a restore, so any book still
   "processing" must be retried.

Tested results are in the [test report](../test-reports/final-test-report.md).

## 9. Maintenance

| Task | Command or action |
| --- | --- |
| Update the database schema | `uv run alembic upgrade head` in `apps/api`, as the table owner. Migrations first, code second |
| Roll back a schema change | `uv run alembic downgrade -1` as the owner. Read the migration's docstring first: a downgrade can delete data the newer schema held |
| Count books that need re-embedding | `PYTHONPATH=src python -m uv run python -m kb_api.ingestion.reembed --dry-run` in `apps/api` (settings and `KB_MIGRATION_DATABASE_URL` set) |
| Queue them | The same command without `--dry-run` |
| Update dependencies | `uv sync` (API), `pnpm install` (web). Run the checks below afterwards |
| Run the scanners | `gitleaks`, `semgrep`, `trivy`; read [owasp-checklist.md](../owasp-checklist.md) |
| Check quality with the real models | See "Measuring answer quality" in [apps/api/README.md](../../apps/api/README.md). Uses the free Gemini key and public test books only; embedding quota may delay it |

**Shipping a change** (runbook section 3): pull request into `develop` with `api-ci` and `web-ci`
passing; migrate; deploy the worker and the API; check `/api/v1/health`; do a small upload and a
question. **Rollback**: redeploy the previous images; run `alembic downgrade -1` first only if the
new migration breaks the old code.

**Checks before shipping** (from the repository root unless noted):

```bash
pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm test:e2e            # Playwright and axe; builds first
# in apps/api:
python -m uv run ruff format --check . && python -m uv run ruff check . && python -m uv run mypy
python -m uv run pytest -q -W error   # needs: docker compose up -d db cache
```

## 10. Security best practices

- Keep `kb_app` as the only login the API uses. Check it is neither a superuser nor `BYPASSRLS`.
- Keep the bucket private. Keep R2 keys scoped to that one bucket.
- Keep the Supabase service-role key only on the API host. It must never reach the browser.
- Keep `.env*` files out of git; run `gitleaks` before pushing.
- Keep the web app's security headers (D-66) and check the Content-Security-Policy in a browser
  against the real API, Supabase and R2 addresses after the first deployment (**not yet done**).
- Encrypt backups; restrict who can read the backup folder and the passphrase.
- Treat people's documents as untrusted text. The app never renders document or model text as
  raw HTML and never gives it instructions' authority; do not change that.
- Rotate secrets quarterly and after any suspected leak.
- A deleted account remains in older backups until they expire.
- Scope of what has been checked (static scans, dependency scans, tests, a code review against the
  OWASP Top 10) and what has **not** (a penetration test, a deployed system): see the
  [OWASP checklist](../owasp-checklist.md) and the test report.

## 11. Before real people use it

Work through [go-live-checklist.md](../go-live-checklist.md). The open decisions that block it:

- **Gemini terms.** A free key may use submitted content to improve Google products. The owner has
  decided (D-69) to keep the free key because the app is for personal use. Inviting other people
  to upload files needs a new decision (DESIGN.md P-13, Q-04).
- **Privacy policy and terms** are drafts ([privacy](../privacy-policy-DRAFT.md),
  [terms](../terms-DRAFT.md)); they need the owner's review.
- **First deployment checks:** CSP against real addresses, Task Scheduler registration, `pg_dump`
  version against Supabase's, the backup login, one Sentry event's privacy view.
- **Stable tunnel address** for the API (Tailscale Funnel or ngrok free; untested).
- A reranker is not used in version 1 (D-69); see the [RAG pipeline](../rag-pipeline/rag-pipeline.md).
