# Knowledge Bank: Final Test Report

Report date: 20 December 2026. Covers the audit and hardening programme (phases A to D) on top of
the frontend (FE-1 to FE-13) and backend (BE-0 to BE-10) work. Every number below was read from a
real run on the development machine. Where something was **not** run, the report says so.

## 1. Scope

Tested:

- The web app (`apps/web`) in **mock API mode**: unit, component and end-to-end tests, with
  accessibility checks.
- The API and worker (`apps/api`) against a local PostgreSQL 16 + pgvector and Valkey in Docker,
  with **fake** embedding and answer models.
- The RAG pipeline with the **real** Gemini models on three public test documents.
- Backup, encrypted backup and restore scripts, locally.
- Static security scans of the code, dependencies and git history.

Not tested (see section 10): a deployed system, the web app against the real API in a browser
suite, a load test, a penetration test, a screen reader, real Safari and Edge, real phones.

## 2. Environment

| Item | Value |
| --- | --- |
| Machine | Windows 11, developer PC |
| Node / pnpm | Node 24, pnpm workspaces + Turborepo |
| Python | 3.11 (pinned by the backend), managed with `uv` |
| Database | `pgvector` image, PostgreSQL 16, in Docker (local only) |
| Queue and counters | Valkey, in Docker |
| Browsers (e2e) | Playwright: Chromium, Firefox, WebKit (3 projects) |
| Models | Fake models for the suite; Gemini free-tier key for the real-model evaluation |
| Commit base | Branch `feature/final-3`, after Phase A was merged to `develop` |

## 3. Frontend results

| Check | Result |
| --- | --- |
| ESLint (`pnpm lint`) | Clean |
| TypeScript (`pnpm typecheck`, strict) | Clean |
| Prettier (`pnpm format:check`) | Clean at the end of each phase (re-run at the end of Phase D; see section 11) |
| Unit and component tests (Vitest, `pnpm test`) | **455 passed** (after the AI usage phase; 412 before) |
| End-to-end + accessibility (Playwright + axe, `NEXT_PUBLIC_API_MODE=mock pnpm test:e2e`) | **342 / 342 passed** across 3 browser projects (about 15.5 minutes) before the AI usage phase. After it: 374 passed, 4 failed (all webkit, under heavy machine load, 32 minutes); the four tests passed on a repeat run on their own (17 / 17), and the 36 AI usage tests passed on all three browsers. No full clean run was repeated after that. |
| Production build (`pnpm build`) | Passes |
| Security-header tests (`headers.test.ts`, `e2e/security.spec.ts`) | 12 unit tests and the e2e spec pass |

The web suite runs against the mock API (MSW), which the contract tests keep in step with
`contracts/openapi.yaml`. It does not prove the browser works against the real API.

## 4. Backend results

Run in `apps/api` with the local database and Valkey running.

| Check | Result |
| --- | --- |
| `ruff format --check`, `ruff check` | Clean |
| `mypy` (strict) | Clean |
| `pytest -q -W error` | **741 passed, 12 skipped, 6 deselected** (699 before the AI usage phase) |

- The 12 skipped are tests that need the real LibreOffice (Linux only, run by
  `docker compose run --rm worker-test`) or similar optional setups; they are skipped by design.
- The 6 deselected are the real-model evaluation tests (marker `real_models`), off by default.
- Warnings fail the run (`-W error`).
- The suite includes migrations up and down, row-level-security tests, request-limit tests,
  ingestion, retrieval, chat streaming, account deletion, and a pinned database round-trip count.

## 5. Integration and RAG quality

The real-model evaluation (`apps/api/tests/rag/test_real_models.py`, see D-68) uses three public
documents (NIST, IRS, NASA; the NASA one is a scan with no text) and 19 questions: 6 NIST, 7 IRS,
2 NASA (scan), 4 questions with no answer in the books.

| Measure | Result |
| --- | --- |
| Books read to `ready` | NIST 110 passages, IRS 86, NASA 29 |
| Answer score, run 1 | 89.5 % |
| Answer score, run 2 | 78.9 % (pass mark 85 %) |
| Right page in the top 10 passages | 14 of 15 answerable questions |
| Questions with no answer correctly refused | 4 of 4 |
| Citations to a book other than the one asked about | None |

Run-to-run variation comes from the model. The first two runs used a word-search weight of 1.0.
A sweep over the weight (passages: 10) gave:

| Word weight | Right page found | Mean rank of the right page |
| --- | --- | --- |
| 0.0 | 15 / 15 | 1.6 |
| 0.1 | 15 / 15 | 2.2 |
| **0.2** | **15 / 15** | **2.73** |
| 0.3 | 14 / 15 | 3.13 |
| 0.5 | 14 / 15 | 3.40 |
| 1.0 (previous setting) | 14 / 15 | 4.00 |
| Words only | 9 / 15 | n/a |

The owner chose 0.2 and it is now the setting (`retrieval.py`). The backend suite passes at 0.2,
including a test that fails if the word search outweighs the meaning search.
**The real-model answer score was not re-measured at 0.2**: the free Gemini embedding quota
returned HTTP 429 on later runs, so a clean rerun is still owed. Pass mark and results are small
samples (19 questions, 3 books) and should not be read as a general accuracy figure.

## 6. Backup and restore

Local, with the Docker database:

| Test | Result |
| --- | --- |
| Backup → encrypt → decrypt → `restore-db.sh` into an empty database | Row counts matched (profiles 3, documents 10, shelves 1, messages 0, chunks 0) |
| Wrong passphrase | Exit 1, no plain file left |
| Backup folder inside the repository | Refused, exit 1 |
| Wrong database password | Exit 1, no plain file left |
| `backup_vault` unit tests | 14 passed (round trip, tampering, wrong key, format, prune rules); mutation-checked |

Not tested: a backup of the real Supabase project; the Windows scheduled task firing on its own;
a restore from the file bucket.

## 7. Security testing

| Check | Result |
| --- | --- |
| `gitleaks` over all git history (before and after the history rewrite) | No secrets found |
| `trivy` on `uv.lock`, `pnpm-lock.yaml`, Dockerfiles, compose files | No HIGH or CRITICAL findings |
| `pnpm audit --prod` | No known vulnerabilities |
| `semgrep` | Findings only in migrations, a development tool, CI tag pins (since pinned to commit SHAs) and test regular expressions; none in application code paths |
| Row-level security | Forced on all tables; tests prove one person cannot read another's rows |
| Security headers | CSP, frame-ancestors, nosniff, referrer, permissions, HSTS tested (D-66) |
| Error reports | Sentry events scrubbed (D-64), tested with synthetic events |

**Scope and limits.** These are static scans, tests and a code review against the OWASP Top 10
(see the [OWASP checklist](../owasp-checklist.md)). This is **not** a penetration test and nothing
was tested against a deployed system. The browser's CSP against the real API, Supabase and R2
addresses is not yet verified. Whether a real Sentry event shows clean personal data is not yet
checked.

## 8. Performance

| Item | Result |
| --- | --- |
| Request time | D-63 cut a signed-in request from about eight database round trips to five (pinned by a test); measured on a hosted database, about a third less time per request |
| Vector search | HNSW; measured earlier on 100 people × 1,000 chunks (D-50): 100 % recall with the settings used |
| Load test | **Not run** (needs staging; open item P-19). NFR-001 is not measured |
| Large libraries | Not tested at 2 million vectors; the data export is built in memory |

## 9. Defects found, fixes and regression

| Finding | Fix | Regression protection |
| --- | --- | --- |
| Word search outweighed meaning search; right page ranked lower | Word weight 1.0 → 0.2 (owner decision) | `test_word_search_stays_a_weak_second_signal` |
| One unit test near the 5 s limit failed once under load (not reproduced) | Vitest `testTimeout` 15 s | Repeat runs 400/400, later 412/412 |
| 5 e2e timeouts with 3 workers while Docker ran | Playwright `workers: 2` | Clean 342/342 run |
| No scheduled backup for a free Supabase plan | Encrypted scheduled backup script and settings | 14 unit tests plus the manual runs in section 6 |
| CI actions pinned by tag | Pinned to commit SHAs | CI workflows |
| Missing security headers on the web app | Added with tests; hosted builds fail on bad API settings | 12 unit tests and e2e spec |
| Private working files in git history | History rewritten in a copy; new repository created | gitleaks on the new history |

## 10. Known issues and remaining risks

- Real-model answer score at word weight 0.2 not re-measured (free embedding quota).
- No reranker (decided against for version 1, D-69).
- Scanned PDFs are refused (no OCR).
- The Gemini free key may use content to improve Google products; the owner accepts this for
  personal use (D-69).
- Not tested: deployed system, load, screen reader, real Safari and Edge, real phones, the
  tunnel's stability, the real Supabase backup login.
- Stopping a running answer works only with one API process (D-59).
- A merge commit on the new GitHub repository carries the owner's personal email (cosmetic; fixing
  needs another history rewrite).

## 11. Final run in this phase

Phase D changed documentation only. The checks that apply to it (Prettier on the documents, link
check, `CLAUDE.md`/`GEMINI.md` match, gitleaks) are listed in the completion report. The test
suites were last run in full at the end of Phase C and Phase A (web), as in sections 3 and 4.
