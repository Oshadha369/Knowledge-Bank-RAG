# Technical documentation

For developers who need to understand, maintain or extend Knowledge Bank. It describes the code as
it is on 20 December 2026. Decisions and their reasons are recorded in [DESIGN.md](../../DESIGN.md)
(items `D-nn`); this page points to them rather than repeating them.

Related: [API reference](api-reference.md) · [RAG pipeline](../rag-pipeline/rag-pipeline.md) ·
[Database](../database/README.md) · [Administrator guide](../administrator-guide/administrator-guide.md) ·
[Test report](../test-reports/final-test-report.md)

## 1. System overview

Knowledge Bank is a personal library: a person keeps documents ("books") on shelves, reads and
marks them up in the browser, and asks an assistant questions answered from their own books with
page citations.

```mermaid
flowchart LR
    subgraph Browser
      W[Web app<br/>Next.js / React]
    end
    subgraph "Vercel (free Hobby plan)"
      V[Static + server-rendered pages]
    end
    subgraph "Owner's computer (Docker)"
      API[API<br/>FastAPI]
      WK[Worker<br/>RQ + LibreOffice]
      VK[(Valkey)]
    end
    subgraph "Free-tier services"
      SB[(Supabase<br/>PostgreSQL + pgvector<br/>+ sign-in)]
      R2[(Cloudflare R2<br/>files)]
      GM[Google Gemini<br/>embeddings + answers]
      SE[Sentry<br/>errors]
    end
    W -->|loads from| V
    W -->|sign-in| SB
    W -->|REST + SSE /api/v1<br/>Bearer token| API
    W -->|signed upload / download links| R2
    API --> SB
    API --> VK
    API --> R2
    API --> GM
    VK --> WK
    WK --> SB
    WK --> R2
    WK --> GM
    API -.errors.-> SE
    WK -.errors.-> SE
```

The browser never talks to the database. It signs in with Supabase, then calls the API with the
resulting access token; files go straight between the browser and R2 through short-lived signed
links. Decisions D-65 and `docs/beta-hosting.md` explain why the API runs on the owner's computer
(no paid plan anywhere).

### Technology

| Layer | Choice |
| --- | --- |
| Web | Next.js 16 (App Router), React 19, TypeScript (strict), Tailwind CSS 4, Radix-based components (shadcn/ui style), Lucide icons, TanStack Query, Zustand, React Hook Form + Zod, `react-pdf` / PDF.js, `react-markdown` |
| Web tests | Vitest + Testing Library, Playwright (Chromium, Firefox, WebKit), axe-core, MSW 3 |
| API | Python 3.11, FastAPI, Pydantic v2, Uvicorn, SQLAlchemy 2 (async) on `asyncpg`, Alembic, pgvector-python |
| Background | RQ on Valkey; LibreOffice for office-to-PDF conversion; PDFium (`pypdfium2`) for text |
| Services | Supabase (PostgreSQL, Auth), Cloudflare R2 (S3 API), Google Gemini, Sentry |
| Tooling | pnpm workspaces + Turborepo, uv, Ruff, mypy (strict), pytest, GitHub Actions, Docker Compose |

## 2. Repository layout

```text
apps/web/            Next.js web app (src/app, features, components, lib, mocks; e2e tests)
apps/api/            FastAPI app (src/kb_api), worker, migrations, tests
packages/api-types/  TypeScript types generated from the contract (never edited by hand)
contracts/           openapi.yaml, frozen at 1.0.0
docs/                this documentation, runbook, setup guides, drafts of policy and terms
scripts/             backup, restore, restore drill, scheduled backup
docker/              local database role script, local file store settings
compose.yaml         local stack (API, worker, database, Valkey, file store)
compose.beta.yaml    the owner's beta stack (API, worker, Valkey; real services)
spikes/be-0/         throwaway risk spike whose findings fixed early choices (not used by the app)
```

## 3. Frontend architecture

`apps/web/src/`:

| Folder | Responsibility |
| --- | --- |
| `app/` | Routes and layouts only. `(auth)`: sign-in, sign-up, verify-email, forgot/reset password. `(app)`: library, shelves/[id], documents/[id], notes, search, account |
| `features/<name>/` | One folder per area: `auth`, `shelves`, `documents` (incl. `upload/`), `viewer`, `annotations`, `chat`, `account`, `guide` (first-use help). Each exposes an `index.ts`; a feature never imports another's internals |
| `components/` | Shared pieces (app shell, loading/empty/error states, confirm dialog, status badge); `components/ui/` holds the primitives |
| `lib/api/` | `client.ts` (typed fetch client from the generated types, `unwrap()` turns failures into `ApiError`), `chat-stream.ts` (`askQuestion`, `regenerateAnswer`), `error-messages.ts` (friendly wording per error code) |
| `lib/sse/` | Server-Sent Events parser (Zod-validated events) |
| `lib/auth/` | Auth adapter interface, Supabase adapter (`@supabase/auth-js`), session store |
| `lib/security/` | Security headers and hosted-build checks (D-66) |
| `mocks/` | MSW handlers, in-memory database, seed library, streaming. **The only place mock data or logic may live** (a lint rule enforces it) |

Rules ([CLAUDE.md](../../CLAUDE.md) sections 5 to 7):

- Components call **feature hooks**, hooks call the **typed API client**, the client calls `/api/v1`.
  MSW intercepts at the network, so no application code knows whether it is mocked.
- **Server data lives in TanStack Query** (fetched in the browser, D-08), shared UI state in
  Zustand (open panels, the streaming answer), shareable location in the URL (page, search), the
  rest in local state. Server data is never copied into Zustand.
- Every data view handles loading, empty, error and success.
- API field names stay `snake_case`; types come from the contract (`pnpm generate:api-types`).
- Model and document text is **never rendered as HTML**: answers go through `react-markdown`
  with links, images and raw HTML blocked.
- Modes: `NEXT_PUBLIC_API_MODE=mock` (MSW answers; used for development, tests and demos) or
  `real` (calls the API). The default is `mock`; a Vercel build without the variable stops with an
  error, and one in real mode checks the API and Supabase settings (D-66).
- The reader shows every format as a PDF (the server converts non-PDF files) with a custom
  highlight layer positioned as fractions of the page, so highlights survive zoom and resize.

Design tokens and the visual direction are in `apps/web/src/app/globals.css` and DESIGN.md section 3.
Accessibility is tested with axe on every screen (WCAG 2.1 AA).

## 4. Backend architecture

`apps/api/src/kb_api/`:

| Module | Responsibility |
| --- | --- |
| `main.py` | `create_app()`: settings, database engine, queue, key set, rate limiter, routers, CORS, request-id middleware, error tracking |
| `config.py` | All `KB_` settings with validation (the server refuses to start on a bad value or a `*` CORS origin) |
| `routers/` | Thin HTTP layer: `health`, `shelves`, `documents`, `chat`, `annotations`, `account`, `model_status` |
| `auth/` | `tokens.py` (JWT checks), `keys.py` (JWKS fetch and cache), `ratelimit.py` (per-person and per-address counters), `dependencies.py` |
| `library/` | Shelves and documents: rules, upload tickets, quotas, cleanup, file-type checks |
| `annotations/`, `account/` | Highlights, bookmarks, notes, reading state; profile, export, deletion (with the optional Supabase admin call) |
| `chat/` | `asking.py` (the three short transactions), `generation.py` (running answers, stop), `chats.py` |
| `rag/` | Retrieval, prompt, citations, answer model, service, evaluation ([RAG pipeline](../rag-pipeline/rag-pipeline.md)) |
| `embeddings/` | Embedding providers (Gemini, fake); `quota.py` reads Google's 429 body (window, size, wait) |
| `modelusage/` | The AI usage page's data: `recorder.py` (counts accepted requests and remembers reported limits in Valkey, best effort), `status.py` (pure rules for the answer), `clock.py` (midnight Pacific) |
| `ingestion/` | The worker and the reading pipeline: queue, convert, pdf, office checks, chunking, embedding, re-embed command |
| `db/` | `models.py`, `engine.py` (session per request with `app.user_id`), `profiles.py` |
| `storage/` | `S3Store`: signed links, copy, delete, capped downloads |
| `errors.py`, `middleware.py`, `logging_setup.py`, `observability.py`, `ops/` | The error body, request ids, JSON logs, Sentry with scrubbing, the backup vault tool |

Layers: routers → services (rules) → models; SQL stays in the services/repositories; **blocking
work only in the worker**. The API process never converts files and never embeds passages
(only the question).

### Requests and the database

Each signed-in request: verify the token → rate-limit → open a transaction as the limited role
`kb_app` with `app.user_id` set → make sure the profile exists (one statement) → do the work.
Five round trips remain per request (D-63). Row-level security does the isolation; the code also
checks ownership.

### Background processing

```mermaid
stateDiagram-v2
    [*] --> uploading: upload link issued
    uploading --> processing: file arrived and checked
    processing --> ready: text read, passages saved, vectors saved
    processing --> failed: unreadable, or out of retries
    failed --> processing: "Try again"
    ready --> [*]
```

The API enqueues a job (queue `ingestion`, RQ on Valkey); the worker (`python -m kb_api.ingestion.worker`)
takes one job at a time in a fresh child process, so a crash in a file reader ends only that job.
Timeouts and retry policy: [RAG pipeline section D](../rag-pipeline/rag-pipeline.md#d-document-ingestion-pipeline).
The worker **cannot run on Windows** (RQ forks); it runs in Docker.

### Answers

`POST /chats/{id}/messages` returns Server-Sent Events. The question is saved, passages are found,
the database session is closed, and the model streams its words **with no transaction open** (D-59).
`stop` ends a running answer inside the process that is writing it (with several API processes this
needs Valkey: a known limit).

## 5. Key decisions

| Id | Decision |
| --- | --- |
| D-08 | API data is fetched in the browser through TanStack Query, not by server components |
| D-47, D-48 | Valkey instead of Redis and RQ instead of ARQ; `asyncpg` instead of psycopg |
| D-50 | Search settings for per-person vector filtering (`ef_search`, iterative scan) |
| D-58, D-68 | Hybrid retrieval; the measured effect of the word weight (now 0.2) |
| D-59 | Chat uses three short transactions; the answer is saved however it ends |
| D-61 to D-65 | Operating pack; owner decisions; speed; error tracking; **free-only hosting on the owner's computer** |
| D-66, D-67 | Web security headers and hosted-build checks; scheduled locked backups |

Open items (Proposed or Open in DESIGN.md) need the owner's decision before code depends on them.

## 6. External services and integrations

| Service | Used for | Settings | Free-tier caveat |
| --- | --- | --- | --- |
| Supabase | Database, pgvector, sign-in (JWTs verified by the API against the project's published keys) | `KB_SUPABASE_URL`, `KB_DATABASE_URL`, `KB_MIGRATION_DATABASE_URL`, optional `KB_SUPABASE_SERVICE_ROLE_KEY` (lets account deletion also remove the login) | Idle projects pause after about a week; no backups |
| Cloudflare R2 | Original files and converted PDFs | `KB_STORAGE_*` | Free tier; bucket CORS must list the web address |
| Google Gemini | Embeddings and answers | `KB_GEMINI_API_KEY`, `KB_EMBEDDING_*`, `KB_ANSWER_*` | Free keys have daily and per-minute limits and may let Google use the content |
| Sentry | Error reports (scrubbed, no personal data) | `KB_SENTRY_DSN` | Free plan |
| Valkey | Queue, rate-limit counters | `KB_VALKEY_URL` | Runs in Docker |

Setup steps for each account: [accounts-setup.md](../accounts-setup.md).

## 7. Environment configuration

- API: copy [`apps/api/.env.example`](../../apps/api/.env.example) to `apps/api/.env` (git-ignored).
  Every setting is validated at start and an error names the setting, never its value.
- Web: copy [`apps/web/.env.example`](../../apps/web/.env.example) to `apps/web/.env.local`. Only
  `NEXT_PUBLIC_` values reach the browser: the API address, the mode, the Supabase address and the
  **publishable** key (never the secret key).
- Hosts: web variables on Vercel; API variables stay in the file on the computer running Docker.

## 8. Local development

Prerequisites: Node 24+, pnpm 12+, Python 3.11, uv (`python -m uv`),
Docker. From the repository root:

```bash
pnpm install
pnpm dev                                   # web app, mock mode: http://localhost:3000
docker compose up -d db cache              # database + Valkey for backend work and tests
cd apps/api && python -m uv sync && python -m uv run alembic upgrade head
```

Run the whole stack with real services: [beta-hosting.md](../beta-hosting.md). The web app against
a local API: `NEXT_PUBLIC_API_MODE=real NEXT_PUBLIC_API_BASE_URL=http://localhost:8000/api/v1 pnpm dev`
(in Git Bash add `MSYS_NO_PATHCONV=1`). Steering the mock from the browser console:
`window.__kbMock` (DESIGN.md section 2.5).

## 9. Build and deployment

- **Web:** `pnpm build`. On Vercel the root directory is `apps/web`; `apps/web/vercel.json` turns
  off Git-triggered deploys (nothing deploys until the owner says so, D-19).
- **API and worker:** one `apps/api/Dockerfile` with two targets (`api`, `worker`; LibreOffice only
  in the worker). `compose.beta.yaml` runs them read-only, without capabilities, with the API
  bound to `127.0.0.1` behind a free tunnel.
- **CI:** `.github/workflows/web-ci.yml` and `api-ci.yml` run the same checks as the commands below
  (actions pinned to commit hashes).
- **Migrations:** run from the computer with the owner login before starting a new version.

## 10. Testing architecture

| Level | Tool | Where | What it covers |
| --- | --- | --- | --- |
| Web unit and component | Vitest, Testing Library | `apps/web/src/**/*.test.ts(x)` | Logic, every data state, the mock against the contract |
| Web end to end | Playwright, 3 browsers, axe | `apps/web/e2e/` | User journeys, accessibility, layout at phone/tablet/desktop, zoom to 200% |
| Backend | pytest (real PostgreSQL and Valkey from Docker; stand-in models) | `apps/api/tests/` | Auth, ownership and row-level security, migrations, ingestion, RAG pipeline, chat, annotations, account |
| Real models | pytest marker `real_models` (off by default) | `tests/rag/test_real_models.py` | Quality on real books; spends the Gemini quota |
| Contract | Redocly lint; mock-vs-contract test | `pnpm lint:contract`, `src/mocks/contract.test.ts` | The mock cannot drift from `openapi.yaml` |

Commands: see [CLAUDE.md section 8](../../CLAUDE.md). The backend tests **fail, never skip**, when
the database or Valkey is not running. Results: [test report](../test-reports/final-test-report.md).

## 11. Error handling and logging

- **One error body** with a stable `code`, a friendly `message` and a `request_id`
  ([API reference](api-reference.md#conventions)). The web app maps codes to plain wording
  (`lib/api/error-messages.ts`); status codes and stack traces are never shown.
- **Logs** are one JSON object per line with the request id. Never logged: request bodies, tokens,
  document text, prompts or answers. An exception is logged as its type and place, not its message.
- **Sentry** (when `KB_SENTRY_DSN` is set): errors only, no traces; no user, cookies, headers,
  bodies, query text, database values or local variables; emails, tokens and keys inside messages
  are replaced (D-64). Not confirmed by hand: the privacy view of an event in the Sentry screen.
- Failures in the pipeline end a book as `failed` with a plain reason, never a half-finished state.

## 12. Security considerations

Implemented (each has tests or a documented check; see [OWASP checklist](../owasp-checklist.md)):

- Tokens verified with an algorithm allow-list (ES256, RS256), issuer and audience; anonymous and
  service tokens refused; display names cleaned.
- Isolation by **forced row-level security** plus ownership keys on every table; other people's
  resources are 404.
- Parameterised SQL only; full-text queries built from letters and digits.
- Uploads: allow-list, size and quota limits, first-bytes check, generated storage keys, office
  archives checked for zip bombs and passwords, conversion sandboxed in the worker.
- Prompt-injection hardening: passages are data, escaped, and answers are checked against real
  sources.
- CORS with exact origins; web security headers incl. a Content-Security-Policy (D-66);
  rate limiting per person and per address; daily question and storage limits.
- No secrets in the repository or its Git history (checked with gitleaks on 20 December 2026);
  `.env` files are git-ignored.

**Scope and limits of the security assessment:** the assessment was a code review with automated
scanners (gitleaks, semgrep, trivy, pnpm audit), tests, and independent reviews during the backend
phases. It was **not** a penetration test and **not** run against a deployed system. It does not
prove the system is secure. Known gaps: scripts in the web app keep `'unsafe-inline'`; the rate limiter
lets requests through when Valkey is down; a sign-in token stays valid until it expires after
sign-out; deleting an account does not require a recent sign-in. Dependency and hosting security
depend on the services used.
