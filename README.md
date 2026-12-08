# Knowledge Bank

A personal library on the web: organize documents on shelves, read and annotate them in the browser, and ask an AI assistant questions answered from your own documents, with page citations.

**Status:** frontend development with a mock API. There is no backend yet. See [PLAN.md](PLAN.md).

## Documentation

| File | Purpose |
| --- | --- |
| [PLAN.md](PLAN.md) | Phases and current status |
| [DESIGN.md](DESIGN.md) | Architecture and decisions |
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
| `pnpm format` / `pnpm format:check` | Prettier |

First time running end-to-end tests: `pnpm --filter web exec playwright install chromium`.

## Layout

```text
apps/web/   Next.js app
.github/    CI workflow
```

More folders (`contracts/`, `packages/`) are added by later phases.
