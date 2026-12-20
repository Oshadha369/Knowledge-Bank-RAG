# Go-live checklist

Everything that must be true before real people use Knowledge Bank. It lists what the code
cannot do for itself: accounts, secrets, decisions and checks on real services. Tick each line
only after checking it on the real thing. BE-10 prepared this list; none of it is done yet.

## Decisions the owner must make (DESIGN.md section 14)

- [x] **P-17 Hosting** decided, free plans only: Vercel Hobby (web), the API, worker and queue store on your own computer in Docker behind a free tunnel (D-65, `docs/beta-hosting.md`). Still to do: choose a stable tunnel address, create the Vercel project (`docs/accounts-setup.md`).
- [x] **P-10 / P-13 / Q-04** Gemini: decided 20 December 2026 (D-69): the free key stays, for the
      owner's personal use. Google may use the text sent. If other people are ever invited, decide
      again (the free tier is not allowed for apps for under-18s or for unpaid use in Europe).
- [ ] **P-15** How confirmation emails reach people (custom SMTP on Supabase).
- [ ] **P-18** Error tracking (Sentry) and **P-19** load-test tool.
- [ ] Production settings: `KB_API_DOCS=false` (hides `/docs`, `/redoc`, `/openapi.json`); the address
  limit sees the real client address behind the load balancer (needs a forwarded-header setting).
- [ ] **P-16** Answer caching: wanted or not.
- [ ] Review and approve the privacy policy and terms (`docs/privacy-policy-DRAFT.md`,
      `docs/terms-DRAFT.md`); they are drafts, not legal advice.

## Accounts and services

- [ ] Supabase project created; Auth settings checked (sign-up, email confirmation, session
      length); `KB_SUPABASE_URL` set; real sign-in tried from the web app.
- [ ] Database: migrations applied as the owner; the server signs in as `kb_app`; check
      `select rolsuper or rolbypassrls from pg_roles where rolname = 'kb_app'` returns `f`.
- [ ] Cloudflare R2 bucket (private), access keys with access to that bucket only, CORS rule that
      allows `PUT` from the web app's address only, lifecycle rule expiring `staging/` after a
      day, versioning or replication for backups.
- [ ] Gemini key in `apps/api/.env` (a free key: personal use only, D-69); the real clients run once and adjusted (DESIGN.md
      D-57 and D-58 say they have never been run against Google).
- [ ] Scheduled database backup (D-67, `docs/runbook.md` section 4): settings file outside the repository,
      passphrase written down safely, one manual run exits 0, task registered, one backup opened and
      restored with `scripts/restore-db.sh`, backup folder on a different drive or synced folder.
- [ ] Valkey (managed or a container) reachable from the API and the worker.
- [ ] Domain and HTTPS for the web app and the API; `KB_CORS_ORIGINS` lists the web address only.

## Checks on the real system

- [ ] Web app switched from the sample data to the real API (`NEXT_PUBLIC_API_MODE=real`, the
      Supabase variables in `apps/web/.env.example`) and the Playwright suite run against staging.
- [ ] NFR-001: first word of an answer within 3 seconds for 90% of questions, measured with the
      real model; NFR-002: a 50-page text PDF searchable within 2 minutes.
- [ ] The evaluation on the owner's own test questions and books scores at least 85% (NFR-012).
- [ ] Load test run against staging with the agreed tool (P-19); results recorded.
- [ ] Restore drill passed on a copy of production data (`scripts/restore-drill.sh`, runbook
      section 4); rollback tried once.
- [ ] `docs/owasp-checklist.md` read through on staging; semgrep, gitleaks and trivy clean.
- [ ] Error tracking receives a deliberate test error and shows no personal data.
- [ ] Security headers and TLS checked on the public addresses.
- [ ] Beta with a few real people; defects fixed; no Critical or Major defects open.

## Then

- [ ] The owner approves go-live (PLAN.md BE-10 acceptance). Only the owner's acceptance makes
      BE-10 Done.
