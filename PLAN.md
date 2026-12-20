# Knowledge Bank: Development Plan

The master roadmap. Decisions (D-), proposals (P-) and questions (Q-) are in [DESIGN.md](DESIGN.md). FR/NFR numbers refer to `files/1_SRS_Software_Requirements_Specification.docx`.

## 1. Current status

**As of 17 December 2026:** FE-1 to FE-13 accepted; the frontend is signed off. The owner reports that real users are satisfied with it. Book covers: file-type icons are accepted for version 1 (D-44). Not tested: a screen reader, real Edge and Safari, and phones. The API contract is frozen at 1.0.0. The owner approved BE-0, the risk spike, on 14 December 2026 (`spikes/be-0/FINDINGS.md`), and BE-1 on 16 December 2026, choosing `asyncpg` and Valkey, RQ and `pypdfium2` (D-47, D-48). BE-1 is merged and awaits the owner's acceptance. BE-2 was approved on 16 December 2026, with the recommendations for Q-14 and Q-16 (D-49, D-50); it is finished and awaits review. BE-3 was approved on 16 December 2026 with Q-15 settled (D-51) and `pathspec` (MPL-2.0, development only) accepted as an exception; it is pushed on `feature/BE-3` and awaits review. BE-4 was approved on 17 December 2026 with the local-store recommendation (D-53, D-54); it is merged. BE-5 was approved on 17 December 2026 (RQ on Valkey and `pypdfium2`, scans marked unreadable for now, LibreOffice in the worker image only: D-55, D-56); it is merged. BE-6 was approved on 17 December 2026 with the fake provider only (D-57); it is merged. BE-7 was approved on 17 December 2026 with fake models only (D-58); it is merged. BE-8 was approved on 18 December 2026 with fake models only (D-59); it is merged. BE-9 was approved on 18 December 2026 with account deletion using an optional Supabase admin key (D-60); it is merged. BE-10 was approved on 19 December 2026 "with recommendations" (D-61): its repository-only part (operating docs, backup and restore scripts, OWASP checklist) is done and awaits review; hosting was decided on 19 December 2026 (Vercel and Render, D-62); on 20 December the owner ruled out any paid plan, so the API and worker now run on the owner's computer behind a free tunnel (D-65). The owner then created Supabase (Singapore), Cloudflare R2 and a free Gemini key, and the whole stack was run locally against them: sign-up and sign-in, shelves, an upload to R2, reading by the worker (Docker), embeddings and chat answers with the real model (owner-tested). Request time was cut with D-63. Still open: Sentry (needs the owner's key), the load test and Playwright on staging, the deploy pipeline, the Vercel project, the privacy policy and terms review, a Gemini key for real users (P-13, Q-04; a paid key conflicts with the no-paid rule, so real people's files stay out), the beta and the launch.

**Final audit (20 December 2026, owner-approved phases A to D):** Phase A web security headers and pinned CI actions (D-66, merged); Phase B scheduled locked backups and steadier tests (D-67); Phase C real-model answer-quality evaluation, word weight lowered to 0.2 (D-68); Phase D documentation: README, user manual, administrator guide, technical documentation, database guide, RAG pipeline, test report and release notes in `docs/`. Decided: no reranker, the Gemini free key stays for personal use, MIT licence (D-69). Phases B to D and the licence await the owner's commit. After the audit the owner approved one more phase, the AI usage page (D-70, contract 1.1.0): built and tested, awaiting review. Not done: the real-model score rerun at 0.2 (free embedding quota), the first real deployment and its checks, and where CI runs now that the private repository's free Actions minutes are used up.

**Decisions recorded 9 December 2026:** specifications approved as baseline (D-17); owner creates the Git/GitHub repository (D-18); CI in FE-1, no deployment without approval (D-19); license policy accepted (D-20).

**Next:** the owner creates the Vercel project (`docs/accounts-setup.md`; no paid plans anywhere, the API and worker run on the owner's computer, `docs/beta-hosting.md`, D-65) and reviews the privacy policy and terms drafts; then staging is set up and tested (`docs/go-live-checklist.md`). The Supabase, R2 and Gemini accounts exist and work locally. Before that, the owner reviews BE-9, and sends test questions about their own documents for the real evaluation, then creates a free Supabase project and puts its keys in the git-ignored `.env` files (`apps/api/.env`, `apps/web/.env.local`) so sign-in can be tried for real. Decide P-15 (confirmation emails) at the same time. Still open from BE-0: P-10, P-11 and P-13 and Q-04 (DESIGN.md sections 14 and 15); they are needed from BE-6 and before real users. BE-10 needs its own approval, and so does using a real Gemini key (P-10, P-13, Q-04). P-16 (answer caching) is open.

Found on the development machine:

| Tool | State |
| --- | --- |
| Node.js | 24.22.3. FE-1 chose Node 24 for CI and `engines` (the specification's example said 22) |
| pnpm | 12.26.0 |
| Docker | 29.9.3 (needed only for the backend) |
| Git | 2.56.1; repository created by the owner (`main`, remote on GitHub) |
| Python | 3.13 on the machine; the backend pins 3.11 (installed through `uv` 0.13.15) |

Installed in FE-1 (`apps/web` unless noted):

| Package | Version |
| --- | --- |
| next / react / react-dom | 16.5.1 / 19.3.1 / 19.3.1 |
| typescript | 6.0.3 (pinned below 6.1, see CLAUDE.md section 9) |
| tailwindcss, @tailwindcss/postcss | 4.3.5 |
| clsx, tailwind-merge, class-variance-authority, lucide-react, tw-animate-css | 2.1.1, 3.7.3, 0.7.1, 1.88.0, 1.4.0 |
| eslint / eslint-config-next | 9.39.5 (deprecated; pinned) / 16.5.1 |
| vitest, jsdom, @testing-library/react, jest-dom, user-event | 5.1.2, 31.0.1, 16.3.3, 8.0.0, 14.6.14 |
| @playwright/test, @axe-core/playwright | 1.65.2, 4.14.1 |
| turbo, prettier, prettier-plugin-tailwindcss (root) | 2.11.14, 3.10.2, 0.8.1 |

Installed in FE-2:

| Package | Version |
| --- | --- |
| @tanstack/react-query | 5.108.6 |
| zod | 4.6.7 |
| openapi-fetch | 0.17.0 |
| idb-keyval (mock database storage) | 6.3.0 |
| msw (dev; also ships `public/mockServiceWorker.js`) | 3.0.9 |
| yaml, ajv, ajv-formats (dev; contract-checking tests) | 2.9.1, 8.20.0, 3.0.1 |
| @knowledge-bank/api-types (workspace package) | 0.0.0 |
| openapi-typescript, @redocly/cli (root, dev) | 7.13.0, 2.87.0 |

Installed in FE-3:

| Package | Purpose |
| --- | --- |
| radix-ui (single package) | Primitives behind the shadcn/ui components (MIT) |
| sonner | Toast messages (MIT) |
| @fontsource/atkinson-hyperlegible | The app typeface, self-hosted (OFL) |

The shadcn/ui CLI also tried to add the npm packages `cn` and `next-themes`; both were removed (the app is light-only and `cn` is our own helper).

Installed in FE-8:

| Package | Purpose |
| --- | --- |
| react-pdf 11.1.0 | Draws PDF pages and a selectable text layer (MIT) |
| pdfjs-dist 6.5.438 | The PDF engine behind react-pdf; listed directly so its worker file can be loaded (Apache-2.0). Keep the version equal to the one react-pdf asks for |

Installed in FE-4:

| Package | Purpose |
| --- | --- |
| zustand 5 | Shared UI state: assistant open, split width (MIT) |
| react-hook-form, @hookform/resolvers | Shelf form with Zod validation (MIT) |
| react-resizable-panels (via shadcn/ui `resizable`) | The draggable, keyboard-operable divider (MIT) |

Installed in FE-10:

| Package | Purpose |
| --- | --- |
| react-markdown 10.1.0 | Shows answers written in Markdown, without raw HTML (MIT) |

Installed in BE-1 and BE-2 (`apps/api`, all MIT, BSD or Apache-2.0; `uv.lock` pins the rest):

| Package | Purpose |
| --- | --- |
| fastapi, uvicorn | The web framework and its server (MIT, BSD) |
| pydantic-settings | Settings read from the environment (MIT) |
| sqlalchemy (with asyncio), alembic, asyncpg, pgvector | The tables, the migrations, the database driver and the vector column type (MIT, MIT, Apache-2.0, MIT). `greenlet` and `mako` come with them (MIT and PSF-2.0, MIT) |
| ruff, mypy, pytest, httpx2 (dev) | Lint and format, types, tests, and the client the tests send requests with (MIT, MIT, MIT, BSD) |

Installed in BE-3:

| Package | Purpose |
| --- | --- |
| pyjwt[crypto] 2.15.1, cryptography | Checks the signed sign-in tokens (MIT; Apache-2.0 or BSD-3). `cffi` (MIT-0) and `pycparser` (BSD-3) come with it |
| valkey 6.2.0 | Counts requests for the limits, talking to Valkey (MIT) |
| @supabase/auth-js 2.120.1 (`apps/web`) | The browser's sign-in client; the smaller part of supabase-js, only `tslib` comes with it (MIT) |
| pathspec (dev only, via mypy) | **MPL-2.0.** Accepted by the owner as a development-only exception; never in the Docker image |

Installed in BE-4 (`apps/api`):

| Package | Purpose |
| --- | --- |
| boto3 1.45.2 | Makes the signed links and talks to the S3-compatible file store; works with R2 (Apache-2.0). `botocore`, `s3transfer`, `jmespath`, `python-dateutil` and `urllib3` come with it (Apache-2.0, Apache-2.0, MIT, BSD-3, MIT) |
| boto3-stubs[s3], pyyaml, types-pyyaml (dev) | Types for boto3; reading the contract in the contract test (MIT, MIT, Apache-2.0) |
| SeaweedFS image (`docker compose` only) | A local S3-compatible store for development (Apache-2.0) |

Installed in BE-5 (`apps/api`):

| Package | Purpose |
| --- | --- |
| rq 3.1.0 | The job queue on Valkey (BSD-2). Brings `redis` 8.2.1 (the client RQ uses, MIT), `croniter` 8.0.0 (MIT) and `click` (BSD-3) |
| pypdfium2 5.15.2 | Reads PDF text and page counts (BSD-3 and Apache-2.0; bundles PDFium, BSD-3/Apache-2.0) |
| LibreOffice (worker image only, `libreoffice-writer-nogui`, `-calc-nogui`, `-impress-nogui`, with DejaVu and Liberation fonts) | Turns Word, Excel, PowerPoint, text and Markdown into PDF. **MPL-2.0**: accepted by the owner on 17 December 2026 as a separate, unmodified program in the worker image only, never linked into our code and not in the API image |

Installed in BE-6 to BE-9: nothing. Both Gemini clients use the standard library, so no package was added.

Not installed: Storybook (not needed so far). A package arrives in the phase that needs it.

### Phase overview

| Phase | Name | Status |
| --- | --- | --- |
| DOC | Documentation foundation | Done (accepted; repository created) |
| **Frontend** | | |
| FE-1 | Repository and frontend foundation | Done |
| FE-2 | API contract and mock API | Done |
| FE-3 | Shared UI component system | Done |
| FE-4 | Layout, navigation and shelves | Done |
| FE-5 | Authentication and account | Done |
| FE-6 | Document management | Done |
| FE-7 | Document upload | Done |
| FE-8 | Document viewer | Done |
| FE-9 | Highlights, notes and bookmarks | Done |
| FE-10 | RAG chat and streaming | Done |
| FE-11 | Chat history and conversations | Done |
| FE-12 | Responsive, accessibility and polish | Done |
| FE-13 | Frontend validation and sign-off | Done |
| **Backend** | **Each phase needs explicit approval** | |
| BE-0 | Risk spike | Findings reviewed; P-10, P-11, P-13 and Q-04 still open |
| BE-1 | Backend foundation | Merged; awaiting acceptance |
| BE-2 | Database and migrations | Merged; awaiting acceptance |
| BE-3 | Authentication and authorization | Awaiting review |
| BE-4 | Shelf, document and storage APIs | Awaiting review |
| BE-5 | Ingestion and processing | Awaiting review |
| BE-6 | Embeddings and vector storage | Awaiting review |
| BE-7 | Retrieval and RAG pipeline | Awaiting review |
| BE-8 | Chat API and streaming | Awaiting review |
| BE-9 | Annotation and account APIs | Awaiting review |
| BE-10 | Integration, security and deployment | In progress |
| AUDIT | Final audit, phases A to D (security headers, backups, answer quality, documentation) | A merged; B to D awaiting commit and acceptance |

Statuses: Not started, In progress, Awaiting acceptance, Done, Locked. Only the owner's acceptance makes a phase Done.

## 2. How phases work

1. The owner authorizes one phase.
2. The agent implements it, validates it, reports and stops.
3. The owner reviews, pushes to GitHub, and authorizes the next phase.

**Every frontend phase must also meet this baseline**, which is not repeated below:

- Lint, typecheck, tests, production build and Playwright pass; axe reports no violations on new screens.
- Loading, empty, error and success states exist.
- New screens work by keyboard and at desktop, tablet and phone widths.
- Documentation matches the result.

The source plan has five frontend sprints (F1–F5) and six backend sprints (B1–B6). They are split here into smaller phases to suit the approve-and-push workflow. Mocking comes early because every screen depends on it.

## 3. Frontend phases

### FE-1: Repository and frontend foundation

| | |
| --- | --- |
| Objectives | A clean, strict workspace that later phases build on |
| Scope | pnpm + Turborepo monorepo; Next.js app; strict TypeScript; Tailwind and shadcn/ui setup; ESLint and formatting; Vitest, Testing Library, Playwright, axe; `.gitignore`, `.env.example`, README; GitHub Actions web CI (no deployment, D-19) |
| Dependencies | DOC accepted; repository created by the owner (D-18) |
| Deliverables | A running placeholder page; scripts for dev, lint, typecheck, test, build and e2e; pinned versions recorded in section 1 |
| Testing | One sample unit, component, e2e and axe test |
| Acceptance | A fresh clone installs and passes every script; no backend code |
| Status | Awaiting acceptance. Format, lint, typecheck, 3 unit tests, build, 2 Playwright tests (incl. axe) pass locally; the GitHub Actions run has not been seen yet |

### FE-2: API contract and mock API

| | |
| --- | --- |
| Objectives | Let the whole frontend work without a backend, through the same interface the backend will provide |
| Scope | `contracts/openapi.yaml`; generated types; API client; TanStack Query setup; MSW handlers; persistent mock store; seed data; mock SSE with delays and failures; SSE parser |
| Dependencies | FE-1; decisions D-21 to D-26 |
| Deliverables | Draft contract; mock API covering every endpoint; sample PDFs (generated from text written for this project); a way to reset and to trigger errors |
| Testing | Contract linting; parser tests (split chunks, multi-byte text, errors, missing `done`); handler tests |
| Acceptance | Every contract endpoint answers; data survives reload; mock mode works in dev and production builds; no mock code outside `src/mocks` |
| Status | Awaiting acceptance. Format, lint, contract lint, typecheck, 122 unit tests, production build and 7 Playwright tests (service worker, IndexedDB reload, streaming in pieces, PDF, upload) pass locally; the dev server and the GitHub Actions run have not been seen with the final code |

### FE-3: Shared UI component system

| | |
| --- | --- |
| Objectives | A consistent, simple, accessible look |
| Scope | Design tokens; typography; shadcn/ui primitives; shared empty, error, loading, confirm, badge and toast components; Storybook only if it proves useful |
| Dependencies | FE-1; Q-11 |
| Deliverables | Visual options for the owner; chosen tokens; a component gallery page |
| Testing | Component tests for interaction and keyboard; contrast checks |
| Acceptance | Owner approves the look; text meets AA contrast; targets are at least 44 px; no one-off colors |
| Status | Awaiting acceptance. Built: tokens for the chosen direction A (the B and C options and the switcher were removed), 15 shadcn/ui primitives enlarged to 44 px, shared components (page header, empty, error, loading, confirm, status badge, toast), palette/icon/error-message helpers, `/design` gallery. Tests: contrast (22), component and keyboard behavior, Playwright axe and 44 px checks. Storybook not used (the gallery is enough) |

### FE-4: Layout, navigation and shelves

| | |
| --- | --- |
| Objectives | Move around the library easily |
| Scope | App shell; persistent shelf sidebar; library home; create, rename, recolor, delete and move shelves (FR-010 to FR-013); empty chat panel with launcher and split layout |
| Dependencies | FE-2, FE-3; P-01, P-05 |
| Deliverables | Navigable app with working shelves |
| Testing | Shelf e2e, including duplicate name and delete warning; layout tests |
| Acceptance | Switching shelves takes one click; deleting states the number of books; the split divider works by mouse and keyboard |
| Status | Awaiting acceptance. Built: app shell with always-visible shelf sidebar (menu button on small screens), library home, shelf page, create/change/move/delete shelves, empty assistant panel with launcher, side-by-side split with a draggable and keyboard-operable divider, full-screen assistant on small screens. Tests: list logic, shelf flows against the mock API, assistant state, Playwright for shelves, duplicate name, delete warning, divider by mouse and keyboard, phone layout, axe and 44 px targets. The shelf page shows the book count only; the list of books is FE-6 |

### FE-5: Authentication and account

| | |
| --- | --- |
| Objectives | Complete sign-in and account flows against a mock |
| Scope | Sign up, sign in, sign out, reset password, verify email, Google button; signed-in guard; display name, usage, account deletion (FR-001 to FR-005, FR-050); AI-provider consent text; data export if Q-08 includes it |
| Dependencies | FE-4; P-08 (data export endpoint exists, D-24) |
| Deliverables | Auth and account screens; auth adapter with mock implementation |
| Testing | Form validation; e2e for each flow, wrong password and expired session |
| Acceptance | All flows work in mock mode; no real passwords stored; account deletion needs explicit confirmation |
| Status | Awaiting acceptance. Built: auth adapter (`lib/auth`) with a mock implementation in `src/mocks/auth`; sign in, sign up with emailed-code confirmation, forgot and reset password, Google button, sign out; signed-in guard that returns people to where they were going, including after the server ends a session; account page with name, usage, data download, delete account (type DELETE); AI-provider text at sign-up and on the account page. Each sample account has its own library; passwords are kept only as salted hashes. No new packages. Tests: auth logic and mock adapter, form and guard behavior, account page, Playwright for every flow including wrong password, expired session, account deletion, axe and 44 px targets |

### FE-6: Document management

| | |
| --- | --- |
| Objectives | Find and manage books |
| Scope | Grid and list views; processing status; rename, move, delete, download, retry; name search in a shelf and across the library (FR-014, FR-021 to FR-024, FR-026). Text search (FR-027, Could) only if the owner asks |
| Dependencies | FE-4 |
| Deliverables | Shelf screen with all document actions |
| Testing | Component tests for every status; e2e for each action; long names and large shelves |
| Acceptance | Every status is clear without relying on color; failed actions lose nothing; deletion confirms first |
| Status | Awaiting acceptance. Built: card and row views (remembered), status in words with polling while a book is being read, rename, move, download, delete (says what goes with the book), retry with the reason shown, name filter on a shelf, library-wide search at `/search` from a sidebar box, "Show more" for long shelves. No new packages. Tests: every status, long names, paging, each action including a failed rename that keeps the typed name; Playwright for each action, search, processing finishing by itself, phone, tablet, axe and 44 px targets. Book names are not links yet because the viewer is FE-8 |

### FE-7: Document upload

| | |
| --- | --- |
| Objectives | Make adding books effortless |
| Scope | Drag-and-drop and picker, multiple files; type, size and quota checks; progress; background processing (FR-020, FR-021, FR-025, FR-050, FR-052) |
| Dependencies | FE-6 |
| Deliverables | Upload dialog and progress display |
| Testing | Validation tests; e2e for success, wrong type, too large, over quota, failed upload and reload during processing |
| Acceptance | One bad file does not stop the others; each rejection says why; status is right after reload; uploaded PDFs can be opened later in FE-8 |
| Status | Done. Built: add-books window (drag and drop, picker, many files); checks for kind, empty, size and storage before sending; up to three uploads at a time with progress, cancel, remove and try again; refusals from the server explained and leave no half-made book; uploads carry on when the window closes; an unfinished upload left by a reload is labelled and can be deleted. No new packages. Fixed: the shared Progress bar did not report its value to screen readers. Tests: file checks, the uploader against the mock (one bad file, retry, cancel, storage across a batch), the XHR wrapper, the window, Playwright for success, wrong type, empty, too big, server refusal, interrupted upload, reload while being read, phone, axe and 44 px targets |

### FE-8: Document viewer

| | |
| --- | --- |
| Objectives | Comfortable in-page reading |
| Scope | Start with a short highlight-coordinate prototype (risk R06). Then: full-width PDF viewer, zoom, fit to width, page navigation, remembered position, split with chat panel (FR-030, FR-031, FR-036, FR-037, FR-041) |
| Dependencies | FE-6, FE-7 |
| Deliverables | Viewer screen; confirmed highlight approach |
| Testing | Coordinate unit tests; e2e for navigation, zoom, position and `?page=` links; a document of 300 or more pages |
| Acceptance | Opens in the same page; text is selectable; long documents scroll smoothly; corrupt files show a friendly error |
| Status | Done. Built: the book opens at `/documents/{id}` inside the app frame; page buttons, a page box, zoom steps and fit to width; the last page and zoom are remembered; a `?page=` link wins over the remembered page and a number past the end opens the last page; selectable text; only pages near the screen are drawn; the assistant opens beside the book and the pages refit; messages for a book still being read, failed, missing, unreachable and damaged. Books on a shelf now have an Open button and a name link. Highlight prototype: the coordinate maths and a browser check that a selection keeps the same fractions at every zoom. New packages: react-pdf 11.1.0 (MIT) and pdfjs-dist 6.5.438 (Apache-2.0). Tests: layout, zoom and coordinate unit tests; component tests for each state and the saving of the place; Playwright for opening, selecting text, navigation, `?page=`, zoom, remembered place, a 320-page book, a damaged file, a missing book, the assistant beside the book, coordinates at six zoom levels, keyboard, axe, 44 px targets and a phone |

### FE-9: Highlights, notes and bookmarks

| | |
| --- | --- |
| Objectives | Let readers mark up and remember |
| Scope | Colored highlights; notes on highlights; bookmarks; document and library notes; annotation side panel (FR-032 to FR-035) |
| Dependencies | FE-8; P-03 |
| Deliverables | Annotation tools and panel; notes screen |
| Testing | e2e create, edit, delete and reload; position checks at 50%, 100% and 200% zoom, after resize and on rotated pages |
| Acceptance | Annotations survive reload and stay on their text at every tested zoom; all annotations are reachable by keyboard |
| Status | Done, accepted 13 December 2026 |

**Found in earlier phases by the FE-9 review, fixed at the owner's request (2026-12-13), each with a test that failed before the fix:**

- `safeNextPath` (FE-5) now refuses control characters. A tab or newline after the first slash let a crafted `?next=` send a person to another website after signing in.
- The upload list (FE-7) is cleared, and running uploads are stopped, when the session ends or passes to someone else.
- `askQuestion` and `regenerateAnswer` (FE-2) now send the sign-in token, and a 401 ends the session.

### FE-10: RAG chat and streaming

| | |
| --- | --- |
| Objectives | Ask questions and trust the answers |
| Scope | Chat panel; streamed answers; mention several documents; citations that open the page; stop, regenerate, copy; not-found, quota and provider errors (FR-040, FR-041, FR-043 to FR-046, FR-048, FR-049). Grounding is simulated until the backend |
| Dependencies | FE-8; P-06 |
| Deliverables | Working single-conversation chat |
| Testing | Stream-state tests; e2e for mentions, citations, stop, error and retry; lost connection |
| Acceptance | Asking about two books cites only those two; a citation opens the right page beside the chat; stopping keeps partial text; mention picker works by keyboard |
| Status | Done, accepted 13 December 2026 |

One conversation at a time: the panel shows the most recent one, and a new one is made with the first question. Listing and switching are FE-11. New dependency: `react-markdown` 10.1.0 (MIT).

### FE-11: Chat history and conversations

| | |
| --- | --- |
| Objectives | Keep several conversations |
| Scope | List, create, switch, rename, delete; message history; follow-ups (FR-042, FR-047); citations to deleted books |
| Dependencies | FE-10 |
| Deliverables | Conversation list and management |
| Testing | e2e for each action, reload, switching during a stream, and long histories |
| Acceptance | Conversations persist and never mix; switching mid-answer loses nothing |
| Status | Done, accepted 13 December 2026 |

No new packages. Follow-up questions are sent in their conversation; the mock imitates context by borrowing the earlier question's words, and real rewriting is backend work. Also fixed: delete confirmations (books, shelves, notes, since FE-5) showed the normal button color instead of the danger color.

### FE-12: Responsive, accessibility and polish

| | |
| --- | --- |
| Objectives | Raise the whole app to release quality. Each phase already meets the baseline; this is the audit across all of them |
| Scope | Every screen at phone, tablet and desktop; WCAG 2.1 AA audit; first-use guide; performance; wording (NFR-001, NFR-005, NFR-006, NFR-010) |
| Dependencies | FE-5, FE-9, FE-11 |
| Deliverables | Audit results and fixes; first-use guide |
| Testing | axe on all screens; manual keyboard and screen-reader pass; 200% zoom; Chromium, Firefox and WebKit |
| Acceptance | No serious accessibility issue; pages load in under 2 seconds in mock mode on a typical connection |
| Status | Done, accepted 13 December 2026 |

No new packages; Playwright's Firefox and WebKit browsers were added to local and CI test runs. Fixed: at 320 px and at 200% zoom, dialogs overflowed sideways, the shelf menu piled its links on top of each other, and a book or the assistant had little room; shelf names were cut off beside the assistant; section headings skipped a level. Not done, and left for FE-13: a manual screen-reader pass, and checks on real Safari, Edge and phone hardware (the tests use automation builds).

Audit findings left open: a book card's title link is 25 px tall (its Open button is full size); at 200% zoom the book tools still take four rows; on one first visit the library took 2.06 s on a simulated 10 Mbit/s connection (repeat visits 0.9 to 1.6 s); an answer can show formatting marks such as `**` while it is being written. Intermittent under load: one unit test (books that cannot be looked up) and one WebKit test (long history) each failed once and passed on repeat.

### FE-13: Frontend validation and sign-off

| | |
| --- | --- |
| Objectives | Prove the frontend is complete |
| Scope | Check every UI requirement; usability test with 3–5 target users (arranged by the owner); fix defects; freeze contract v1.0; preview deployment only if separately approved |
| Dependencies | FE-12 |
| Deliverables | Requirement checklist; test report; contract v1.0; final prototype |
| Testing | Full suite, plus a scripted manual run of the SRS acceptance criteria that apply to the UI |
| Acceptance | All Must UI requirements demonstrated; no Critical or Major defects; **owner signs off** |
| Status | Done, signed off 14 December 2026 |

> **Gate.** Sign-off on FE-13 does not authorize the backend. The owner must approve backend development separately.

## 4. Backend phases (planned only, locked)

This section is a roadmap. Nothing in it may be started without the owner's explicit approval. Details will be refined then.

### BE-0: Risk spike

| | |
| --- | --- |
| Objectives | Test the riskiest assumptions before building |
| Scope | Throwaway: upload one PDF, extract, embed, store, answer one question with a citation; check models, terms, limits and licenses |
| Dependencies | FE-13; backend approval; Q-03, Q-04, Q-10, Q-17; P-09 |
| Deliverables | Findings and recommended changes; chosen models and libraries |
| Testing | Measured latency and quality on real, messy documents |
| Acceptance | Each question answered with evidence; contract changes agreed |
| Status | Findings written 15 December 2026 and merged; P-12 and P-14 decided 16 December 2026; P-10, P-11, P-13 and Q-04 open |

### BE-1: Backend foundation

| | |
| --- | --- |
| Objectives | A runnable, testable API skeleton |
| Scope | FastAPI project; configuration; error envelope; logging with request IDs; health endpoint; Docker Compose; API CI |
| Dependencies | BE-0; P-12 and P-14 (decided) |
| Deliverables | `apps/api` running locally with Swagger |
| Testing | pytest, Ruff, mypy; startup fails on missing configuration |
| Acceptance | One command starts the stack; CI is green |
| Status | Built and merged 16 December 2026; awaiting the owner's acceptance |

### BE-2: Database and migrations

| | |
| --- | --- |
| Objectives | A safe, versioned schema |
| Scope | SQLAlchemy models; Alembic migrations; pgvector; indexes; row-level security |
| Dependencies | BE-1; Q-14 and Q-16 (decided: D-49, D-50) |
| Deliverables | Full schema, including the fields FE-2 added to the contract (D-25) |
| Testing | Migrate up and down on a pgvector container; policy tests with the real application role |
| Acceptance | Cross-user access fails at database level |
| Status | Built 16 December 2026 (approved the same day); awaiting the owner's review |

### BE-3: Authentication and authorization

| | |
| --- | --- |
| Objectives | Only owners reach their data |
| Scope | Supabase Auth; JWT verification; user context; rate limits; real auth adapter in the web app (FR-001 to FR-003) |
| Dependencies | BE-2; Q-15 (decided: D-51) |
| Deliverables | Protected API; working sign-in |
| Testing | Expired, forged and wrong-audience tokens; cross-user tests |
| Acceptance | Other users' resources always return 404; only health is public |
| Status | Awaiting review. Built and tested without a Supabase project: tokens are signed with locally made keys. **Not verified:** a real sign-up, sign-in, Google sign-in and password reset against Supabase, because no project exists yet. The "other users' resources return 404" rule needs resource endpoints, so it is tested from BE-4 on; here the database-level separation is tested (BE-2) and every route except health is proven to require sign-in |

### BE-4: Shelf, document and storage APIs

| | |
| --- | --- |
| Objectives | Real library management |
| Scope | Shelf and document endpoints; R2 signed URLs; upload completion; quotas; file cleanup |
| Dependencies | BE-3 |
| Deliverables | Endpoints matching the contract, with a stub worker |
| Testing | Contract tests; quotas; type spoofing; idempotent completion |
| Acceptance | Upload reaches Ready through the stub; deletion leaves no files |
| Status | Awaiting review. Tested with files in memory and with real signing; **not verified:** an upload from a browser, or against a real R2 bucket (no bucket yet; DESIGN.md section 9.3 lists what to set up in R2) |

### BE-5: Ingestion and processing

| | |
| --- | --- |
| Objectives | Turn any supported file into readable pages and text |
| Scope | Queue and worker; PDF conversion; extraction; OCR; chunking; retries; sandbox limits (FR-037, FR-052, NFR-007) |
| Dependencies | BE-4; Q-03, Q-09 |
| Deliverables | Worker handling all six formats |
| Testing | Sample set including scans, tables, corrupt and hostile files |
| Acceptance | Page numbers are right; failures give a friendly reason and keep the original |
| Status | Awaiting review. Approved 17 December 2026 with RQ on Valkey and `pypdfium2` (D-47), scans marked unreadable for now (Q-09, D-56) and LibreOffice accepted for the worker image only. Tested with generated PDFs and Office files, a real queue and worker run against Valkey, and a real PostgreSQL. **Not verified:** a book uploaded from a browser and read end to end through the real stack, and Office files from real users (the sample set is generated, not collected); see the report for what ran in Docker |

### BE-6: Embeddings and vector storage

| | |
| --- | --- |
| Objectives | Make document text searchable by meaning |
| Scope | Embedding provider; batching and backoff; vector storage; re-embedding job |
| Dependencies | BE-5; Q-04, Q-10 |
| Deliverables | Documents embedded on ingestion |
| Testing | Fake provider in CI; rate-limit and partial-failure tests |
| Acceptance | A 50-page text PDF is searchable within 2 minutes (NFR-002) |
| Status | Awaiting review. Approved 17 December 2026 with the fake provider only: the real Gemini client is written but has **never been run against Google** (no key; P-10 and P-13 still open). Tested with a fake model, a local server that speaks the way Google's guide describes, and a real PostgreSQL. **Not verified:** speed and limits of the real model, so NFR-002 (50 pages in 2 minutes) is only checked for our own part |

### BE-7: Retrieval and RAG pipeline

| | |
| --- | --- |
| Objectives | Find the right passages and ground the answer |
| Scope | Hybrid search; fusion; mention filter; question rewriting; prompt; citations; not-found handling; evaluation set |
| Dependencies | BE-6; Q-13, Q-18; D-50 (repeat the filtered-search check on real books); test questions from the owner |
| Deliverables | RAG service; evaluation suite in CI |
| Testing | Recall and citation accuracy; unanswerable questions; prompt injection; cross-user retrieval |
| Acceptance | At least 85% on agreed measures (NFR-012); mentions never leak other documents |
| Status | Awaiting review. Approved 17 December 2026 with fake models only, P-11, Q-13 and Q-18 settled as recommended (D-58). Evaluation on a small library made for this project scores 95% with the stand-in models (pass mark 85%), which proves the pipeline, **not** the quality of real answers. **Not verified:** any real Gemini answer, meaning search with a real embedding model, D-50 on real books and at 2 million vectors, and the 85% mark on the owner's own test questions (still needed) |

### BE-8: Chat API and streaming

| | |
| --- | --- |
| Objectives | Deliver answers live |
| Scope | Chat and message endpoints; SSE; stop and regenerate; history; caching; daily quota |
| Dependencies | BE-7 |
| Deliverables | Chat API matching the contract |
| Testing | Event order, disconnect, provider failure, quota |
| Acceptance | First token within 3 seconds for 90% of questions (NFR-001); reload shows the same answer |
| Status | Awaiting review. Approved 18 December 2026 with fake models only (D-59). All nine chat operations of the contract are built, with events in order, stop, writing an answer again, a daily limit (default 100) and answers kept however they end; no database transaction is open while the model writes. Tested over real HTTP with the stand-in models and a real PostgreSQL. **Not verified:** a real model, a real browser stream, NFR-001 with a real model (the test measures our own part only), stop behind several server processes. **Not built:** caching (P-16, awaiting the owner's decision) |

### BE-9: Annotation and account APIs

| | |
| --- | --- |
| Objectives | Complete the contract |
| Scope | Highlights, bookmarks, notes, reading state, search, profile and usage, account deletion, data export |
| Dependencies | BE-4 for annotations; BE-8 for usage and full deletion |
| Deliverables | All remaining endpoints |
| Testing | Contract and ownership tests; complete deletion |
| Acceptance | The API matches `openapi.yaml`; deletion removes all user data |
| Status | Awaiting review. Approved 18 December 2026 (D-60). Every operation of the contract is now built and a test checks it. Tested over real HTTP with a real PostgreSQL: ownership of every annotation, validation, paging, the export, and deleting an account (rows, files and, through a stand-in, the login). **Not verified:** the Supabase admin call against real Supabase, a browser. `GET /search` was already built in BE-4 |

### BE-10: Integration, security and deployment

| | |
| --- | --- |
| Objectives | A safe production release |
| Scope | Switch the web app to the real API; e2e on staging; security review; load test; backups; Sentry; CI/CD; privacy policy and terms; user guide and runbook; beta; launch |
| Dependencies | BE-1 to BE-9 |
| Deliverables | Staging, then production; operating documentation |
| Testing | Full Playwright suite on staging; OWASP checklist; scans; restore and rollback drills |
| Acceptance | No Critical or Major defects; all SRS Must requirements pass; restore proven; owner approves go-live |
| Status | In progress. Approved 19 December 2026 (D-61). **Done:** runbook, go-live checklist, OWASP desk check, user guide, privacy policy and terms drafts, backup, restore and restore-drill scripts, `KB_API_DOCS`. **Waiting for the owner:** hosting (P-17), Sentry (P-18), load test (P-19), deploy pipeline (P-20), the Supabase, R2 and Gemini accounts, staging, the web app against the real API, the Playwright suite on staging, the beta and the launch. **Verified locally:** the restore drill, the restore refusal and the backup on the local Docker stack. **Not verified:** nothing has run against real services |

## 5. Requirement coverage

| Requirements | Frontend | Backend |
| --- | --- | --- |
| FR-001 to FR-005 Account | FE-5 | BE-3, BE-9 |
| FR-010 to FR-013 Shelves | FE-4 | BE-4 |
| FR-014, FR-022 to FR-024, FR-026 Manage documents | FE-6 | BE-4, BE-5, BE-9 |
| FR-020, FR-021, FR-025 Upload and status | FE-6, FE-7 | BE-4, BE-5 |
| FR-027 Search inside text (Could) | Deferred unless requested | BE-9 |
| FR-030, FR-031, FR-036, FR-037 Viewer | FE-8 | BE-4, BE-5, BE-9 |
| FR-032 to FR-035 Annotations | FE-9 | BE-9 |
| FR-040, FR-041 Chat layout | FE-4, FE-8, FE-10 | None |
| FR-042, FR-047 Conversations | FE-11 | BE-7, BE-8 |
| FR-043 to FR-046, FR-048, FR-049 Answers | FE-10 | BE-7, BE-8 |
| FR-050 Limits | FE-5, FE-7, FE-10 | BE-3, BE-4, BE-8, BE-9 |
| FR-051 Friendly errors | Every phase | BE-1 |
| FR-052 Background processing | FE-7 | BE-5 |
