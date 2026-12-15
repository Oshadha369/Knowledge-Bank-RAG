# Knowledge Bank

A personal library on the web: organize documents on shelves, read and annotate them in the browser, and ask an AI assistant questions answered from your own documents, with page citations.

**Status:** the frontend is complete and signed off, running on a mock API. The backend is being built phase by phase; so far only its foundation exists (`apps/api`, which the web app does not use yet). See [PLAN.md](PLAN.md).

## Documentation

| File | Purpose |
| --- | --- |
| [PLAN.md](PLAN.md) | Phases and current status |
| [DESIGN.md](DESIGN.md) | Architecture and decisions |
| [FRONTEND-ACCEPTANCE.md](FRONTEND-ACCEPTANCE.md) | Frontend requirement checklist and test report |
| [CLAUDE.md](CLAUDE.md), [GEMINI.md](GEMINI.md) | Rules for AI coding agents (kept identical) |

The original specification Word files are kept locally in `files/` and are not committed.

## Requirements

- Node.js 24 or newer
- pnpm 12 or newer

## Getting started

```bash
pnpm install
cp apps/web/.env.example apps/web/.env   # optional; defaults to mock mode
pnpm dev                                 # http://localhost:3000
```

## Commands

Run from the repository root.

| Command | What it does |
| --- | --- |
| `pnpm dev` | Start the web app |
| `pnpm build` | Production build |
| `pnpm lint` | ESLint |
| `pnpm typecheck` | TypeScript, strict |
| `pnpm test` | Unit and component tests (Vitest) |
| `pnpm test:e2e` | Playwright end-to-end and accessibility tests (builds first) |
| `pnpm lint:contract` | Lint the OpenAPI contract |
| `pnpm generate:api-types` | Regenerate TypeScript types from the contract |
| `pnpm format` / `pnpm format:check` | Prettier |

First time running end-to-end tests: `pnpm --filter web exec playwright install chromium firefox webkit`.

## Layout

```text
apps/web/            Next.js app (src/mocks is the mock API)
packages/api-types/  TypeScript types generated from the contract
contracts/           openapi.yaml, the API contract
.github/             CI workflow
```

## Mock API

Until the backend exists, the app talks to a mock API that runs in the browser (`NEXT_PUBLIC_API_MODE=mock`, the default). Its data is kept in your browser, so changes survive a reload. In the browser console, `window.__kbMock.reset()` restores the sample library; see [DESIGN.md](DESIGN.md) section 2.5 for the other controls. To look around, sign in with `reader@example.com` and the password `reading-room-1`, or create an account (the confirmation code is `123456`; no email is sent).
