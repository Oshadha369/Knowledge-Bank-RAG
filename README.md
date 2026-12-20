# Knowledge Bank

A personal library on the web. Organize documents ("books") on shelves, read and annotate them in
the browser, and ask an AI assistant questions that it answers from your own documents, with page
citations.

**Status:** version 1.0.0 beta. The frontend and backend are built and tested; the first public
deployment is still to come. See [release notes](docs/release-notes/v1.0.0-beta.md) and
[PLAN.md](PLAN.md).

## Features

- Shelves and books for PDF, DOCX, XLSX, PPTX, TXT and Markdown (up to 50 MB each).
- One in-page reader with zoom, highlights, notes and bookmarks.
- Chat that answers only from your books, shows page citations, and says so when the answer is not
  in them. Mention books to limit a question to them.
- An **AI usage** page that shows how much of the AI's daily allowance is left and when it resets (only what can really be known; nothing estimated), and a clear message when it is used up.
- Private by default: each person's data is isolated by row-level security. Download or delete
  everything from the Account page.
- Plain language and large labelled buttons; light theme; keyboard and screen-reader friendly
  (WCAG 2.1 AA checks run on every screen).

## Technology

| Part | Stack |
| --- | --- |
| Web | Next.js (App Router), React, TypeScript, Tailwind CSS, shadcn/ui, TanStack Query, Zustand, PDF.js |
| API | Python 3.11, FastAPI, SQLAlchemy 2 (async), Alembic, RQ worker |
| Data | PostgreSQL 16 + pgvector (Supabase), Cloudflare R2 files, Valkey |
| AI | Google Gemini embeddings and answers |
| Tooling | pnpm + Turborepo, uv, Vitest, Playwright + axe, pytest, GitHub Actions |

## How it works

```mermaid
flowchart LR
  B[Browser: Next.js] -->|/api/v1| A[FastAPI]
  A --> D[(PostgreSQL + pgvector)]
  A --> F[(File store, R2)]
  A -->|queue| W[Worker]
  W --> D
  W --> F
  A --> G[Gemini]
  W --> G
```

An uploaded book is converted, read page by page, cut into passages and embedded. A question is
turned into a vector, matched against passages by meaning and by words, and the best passages go
to the model with instructions to answer only from them and cite pages. Details:
[RAG pipeline](docs/rag-pipeline/rag-pipeline.md) and
[architecture](docs/technical-documentation/architecture.md).

![The shelf screen](docs/user-manual/images/03-library.png)

## Prerequisites

- Node.js 24 and pnpm
- Python 3.11 and [uv](https://docs.astral.sh/uv/) (for the backend)
- Docker (database, Valkey, worker)

## Quick start (frontend with the mock API)

```bash
pnpm install
pnpm dev            # http://localhost:3000, mock mode
```

Sign in with `reader@example.com` and `reading-room-1`, or create an account (the confirmation code
is `123456`; no email is sent). Mock data is kept in the browser; `window.__kbMock.reset()` restores
the sample library.

## Run with the real backend

```bash
docker compose up -d db cache            # PostgreSQL + pgvector, Valkey
cd apps/api
cp .env.example .env                      # fill in; never commit it
python -m uv sync
python -m uv run alembic upgrade head     # as the table owner
python -m uv run uvicorn --app-dir src --factory kb_api.main:create_app --port 8000
```

The worker runs in Docker (`docker compose up --build`). Then set `NEXT_PUBLIC_API_MODE=real` and
the API and Supabase addresses in `apps/web/.env.local` (see `apps/web/.env.example`). The
full list of `KB_` settings is in [apps/api/README.md](apps/api/README.md). Database set-up and
migrations: [database guide](docs/database/README.md).

## Tests

```bash
pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm build
NEXT_PUBLIC_API_MODE=mock pnpm test:e2e     # Playwright + axe
cd apps/api && python -m uv run pytest -q -W error   # needs: docker compose up -d db cache
```

Results: [final test report](docs/test-reports/final-test-report.md).

## Deployment

Free tiers only: web on Vercel, API and worker on your own machine behind a free tunnel
(Cloudflare quick tunnel; the web app on Vercel needs a public address for the API, so the tunnel
stays; running the web app on the same machine would not need one), Supabase, Cloudflare R2, and
the Gemini free key. The app is built for personal use: on the free key Google may use the text
sent to it, so do not upload documents you would not want that for. See [beta hosting](docs/beta-hosting.md),
[accounts setup](docs/accounts-setup.md), [runbook](docs/runbook.md) and the
[go-live checklist](docs/go-live-checklist.md). Nothing is deployed without the owner's approval.

## Documentation

See the [documentation index](docs/README.md): user manual, administrator guide, technical
documentation, API reference, database guide, RAG pipeline, test report, release notes.
Project rules for AI coding agents: [CLAUDE.md](CLAUDE.md) and [GEMINI.md](GEMINI.md).

## Security

Please report a vulnerability privately to the repository owner rather than in a public issue. No
secrets belong in the repository; `.env*` files are git-ignored except `.env.example`.
See the [OWASP checklist](docs/owasp-checklist.md).

## Licence

[MIT](LICENSE).
