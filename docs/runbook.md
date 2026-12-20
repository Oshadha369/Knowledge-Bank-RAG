# Runbook

How to run Knowledge Bank once it is deployed: what runs where, how to ship, undo, back up and
restore, and what to do when something breaks. Written in BE-10 from what the code does today;
the hosting-specific steps (marked **TBD host**) are filled in when the owner chooses a host
(DESIGN.md P-17). Nothing here has been run against a real production system yet.

## 1. What runs where

| Part | What it is | State |
| --- | --- | --- |
| Web app | Next.js (`apps/web`) | none |
| API | FastAPI (`apps/api`, `kb_api.main:create_app`), signed in to the database as the limited role `kb_app` | none (counters in Valkey) |
| Worker | RQ worker (`python -m kb_api.ingestion.worker`) that reads books, runs LibreOffice and makes embeddings | none |
| Database | PostgreSQL 16 with pgvector (Supabase in production) | **everything people store** |
| Valkey | Request counters and the job queue | disposable; losing it only delays jobs and resets limits |
| File store | Private bucket on an S3-compatible service (Cloudflare R2) | **people's files** |
| Sign-in | Supabase Auth | people's logins |
| Models | Google Gemini (embeddings and answers) | none |

The API and the worker are separate processes of the same image family: the worker image also
holds LibreOffice (MPL-2.0), the API image does not.

## 2. Settings and secrets

Every setting is a `KB_` environment variable, listed in `apps/api/README.md` and
`apps/api/.env.example`. The server refuses to start with a missing or invalid one and names it.

- Secrets (database passwords, `KB_GEMINI_API_KEY`, `KB_STORAGE_*`, `KB_SUPABASE_SERVICE_ROLE_KEY`)
  live only in the host's secret store. Never in the repository, in logs, or in `NEXT_PUBLIC_`
  variables.
- The server must sign in as `kb_app`, never as the table owner or a superuser: they skip
  row-level security and every person would see every row. Migrations run as the owner with
  `KB_MIGRATION_DATABASE_URL`.
- `KB_EMBEDDING_PROVIDER` and `KB_ANSWER_PROVIDER` must be `gemini` in production (the `fake`
  ones are for development and tests). The Gemini key must be a **paid** key before real people
  upload files (DESIGN.md P-13, Q-04).
- Rotate a secret by changing it in the secret store and restarting the processes that use it.
  A leaked secret is rotated first and investigated second.

## 3. Shipping a change and undoing it

1. A change reaches `develop` through a pull request; the CI checks (`api-ci`, `web-ci`) must pass.
2. **Migrations first, code second.** Run `alembic upgrade head` as the table owner, then start
   the new API and worker. Every migration in this repository can be undone and a test proves it.
   Write migrations so the previous version of the code still works against the new schema
   (add columns and tables; remove things in a later release).
3. Deploy the worker and the API. **TBD host**: the exact commands, health check and traffic
   switch depend on the host.
4. Check `GET /api/v1/health`, then sign in, upload a small book, wait for "ready", ask a
   question and delete the book.

**Rollback:** redeploy the previous image for the API and the worker. If the new migration is
not compatible with the old code, run `alembic downgrade -1` first as the table owner (a
downgrade can delete data that only the new schema holds, for example migration 0002's
passages without vectors: read its docstring first). If the data itself is damaged, restore a
backup (section 4).

## 4. Backups and restore

Two things hold people's data and both need a backup: **the database** and **the file bucket**.

**Database.** `scripts/backup-db.sh` writes a compressed `pg_dump`; `scripts/restore-db.sh`
restores it into an empty database and refuses one that already has tables.

- Schedule: daily at least, kept for 14 days, in a different place from the database. The free
  Supabase plan has no backups of its own, so use `scripts/backup-scheduled.ps1` (below) from a
  scheduled job; plans with daily backups and point-in-time recovery are paid and not used.
- The backup role must read every row, ignoring row-level security: a superuser, or a login with
  `BYPASSRLS` (best: a dedicated read-only backup role). Even the table owner is not enough,
  because the tables force their policies; `pg_dump` then stops with an error and the script
  keeps no file. Whether Supabase's `postgres` role may do this is **not verified**: check it on
  the real project.
- Give the script the connection through `PGHOST`, `PGPORT`, `PGUSER`, `PGDATABASE` and
  `PGPASSWORD` (not a URL on the command line, where other users of the machine could see it),
  and a folder outside the repository as its argument: it refuses a folder inside a git work tree.
- Only the `public` schema is saved. Sign-in data (`auth`) is Supabase's to back up.
- The script writes the file unencrypted: encrypt it before it leaves the machine.
- Backups hold personal data. Encrypt them at rest, restrict who can read them, and delete old
  ones. A deleted account stays in older backups until they expire: say so in the privacy policy.

**Scheduled backup (Windows, DESIGN.md D-67).** `scripts/backup-scheduled.ps1` runs `pg_dump`
in a throw-away Docker container (no PostgreSQL tools needed), locks the dump with a passphrase
(AES-256-GCM, `kb_api.ops.backup_vault`), deletes the plain file, and removes backups older than 14
days (the newest 3 always stay). Docker Desktop must be running when it fires.
1. Copy `docs/backup-settings.example` to a folder **outside** the repository, fill it in (database
   login, a passphrase of 12 or more characters, and a backup folder; an external drive or a
   synced folder protects you if this computer fails). The file holds secrets: never commit it.
2. **Write the passphrase down somewhere safe.** If it is lost, every backup is unreadable.
3. Try it once by hand: `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\backup-scheduled.ps1 -Settings <your settings file>`.
   It exits 0 and adds a line to `backup.log` in the backup folder; any failure exits 1.
4. Schedule it (run in PowerShell; `StartWhenAvailable` runs a missed backup when the computer is
   next on):
   ```powershell
   $run = '-NoProfile -ExecutionPolicy Bypass -File "<repo>\scripts\backup-scheduled.ps1" -Settings "<settings file>"'
   Register-ScheduledTask -TaskName 'KnowledgeBankBackup' `
     -Action (New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $run) `
     -Trigger (New-ScheduledTaskTrigger -Daily -At 2:30am) `
     -Settings (New-ScheduledTaskSettingsSet -StartWhenAvailable)
   ```
5. Look at `backup.log` (or the newest file's date) every week: nothing tells you if the task stops.
6. To open one: `PYTHONPATH=src KB_BACKUP_PASSPHRASE=... python -m uv run python -m kb_api.ops.backup_vault decrypt <file>.dump.enc <file>.dump`
   in `apps/api`, then restore with `scripts/restore-db.sh` as below.
Not covered: the file bucket (below), and the sign-in data in Supabase's `auth` schema.

**Files.** Turn on object versioning or a second bucket with replication on the file store
(**TBD host**), and add a lifecycle rule that expires `staging/` after a day (upload leftovers).

**Restore drill.** A backup that was never restored is a hope. Run `scripts/restore-drill.sh`
against the local stack: it backs up, restores into a scratch database, compares every table's
row count, checks that the application's role can read each table, and deletes the copy. It
only works on the local stack. Once a quarter, do the same by hand with the two scripts against a
copy of production.
After a real restore run `alembic upgrade head`, then the checks in section 3 step 4.

**After a restore.** Books whose passages were embedded by another model show up in
`python -m kb_api.ingestion.reembed --dry-run`; the worker's queue (Valkey) starts empty, so
any book that was still "processing" must be retried by its owner or re-queued.

## 5. When something breaks

| Sign | Likely cause | What to do |
| --- | --- | --- |
| Everyone gets 401 | Supabase keys unreachable, wrong `KB_SUPABASE_URL`, clock far off | Check the API logs for the auth warnings; check the server clock |
| Everyone gets 429 | Valkey down is **not** this (counters then let requests through); a real flood or a loop in a client | Look at the request logs by `request_id`; raise `KB_RATE_LIMIT_PER_MINUTE` only if legitimate |
| Books stay "processing" | Worker not running or Valkey down | Start the worker; a failed book shows "Try again" and `POST /documents/{id}/retry` re-queues it |
| Books fail with a plain reason | Unreadable file, scan with no text, over `KB_MAX_PAGES` | Expected; the original is kept |
| Chat answers "busy" or fail | Gemini limit or outage | Check the Google console; answers already written are kept and can be written again |
| 503 `storage_unavailable` | File store unreachable or wrong keys | Check the bucket, keys and `KB_STORAGE_ENDPOINT` |
| 503 `account_deletion_incomplete` | Supabase admin call failed after the data was removed | The person retries; check `KB_SUPABASE_SERVICE_ROLE_KEY` |
| 500s | A bug | Find the `request_id` in the person's error report; logs hold the exception name and place, never request bodies |
| Database full or slow | Many chunks and vectors | Check table sizes; the vector index is HNSW (DESIGN.md D-50) |

Every error answer carries a `request_id` (and the `X-Request-ID` header), and every request is
logged with the same id.

## 6. Routine duties

- Weekly: look at the error rate, the queue length and the storage used.
- Monthly: update dependencies (`uv`, `pnpm`), run the scanners (`semgrep`, `gitleaks`, `trivy`) and
  read `docs/owasp-checklist.md`.
- Quarterly: restore drill (section 4), rotate secrets, review who has access to what.
- Before inviting real people: finish `docs/go-live-checklist.md`.

## 7. Known limits that affect operation

- A sign-in token stays valid until it expires (about an hour) after sign-out or account
  deletion; for an hour after deletion the API refuses it (`account_deleted`).
- Stopping a running answer only works when one API process is running (DESIGN.md D-59).
- The data export is built in memory; a huge library makes a large answer (D-60).
- The Gemini clients have never been run against Google (DESIGN.md D-57, D-58): expect to adjust
  them at the first real run.
