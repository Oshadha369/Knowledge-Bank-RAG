# Knowledge Bank: Design

How the system is built and why. [PLAN.md](PLAN.md) says when; [CLAUDE.md](CLAUDE.md) and [GEMINI.md](GEMINI.md) say how agents must work.

**Nothing described here is implemented yet** (9 December 2026).

| Label | Meaning |
| --- | --- |
| Confirmed (D-) | Set by the owner or the specifications in `files/` |
| Proposed (P-) | Recommended here; needs the owner's approval |
| Open (Q-) | Missing or contradictory; needs the owner's decision |

Text without a label summarizes the specifications and is confirmed. The specifications are marked "Draft for review"; the owner approved them as the baseline (D-17), with the corrections recorded here.

## 1. System architecture

A web app, one API service and one background worker. The API and worker share a codebase (modular monolith).

```mermaid
flowchart TD
  B[Browser: Next.js app] -->|REST + SSE, JWT| API[FastAPI /api/v1]
  B -->|sign in| SA[Supabase Auth]
  B -->|signed upload and view URLs| R2[(Cloudflare R2)]
  API --> PG[(PostgreSQL + pgvector)]
  API --> RD[(Redis)]
  API -->|answers, query embeddings| AI[Gemini]
  RD -->|jobs| W[Ingestion worker]
  W --> R2
  W --> PG
  W -->|embeddings| AI
```

During frontend development, MSW in the browser stands in for everything the Next.js app talks to.

| Component | Responsibility |
| --- | --- |
| Web app | All user interface; uploads files directly to storage |
| API | Auth checks, business rules, signed URLs, retrieval, chat streaming |
| Worker | PDF conversion, text extraction, OCR, chunking, embeddings |
| PostgreSQL | Relational data, vectors, full-text search, row-level security |
| R2 | Original files and PDF renditions, in a private bucket |
| Redis | Job queue, rate limits, cache |

## 2. Frontend architecture

### 2.1 Layers

```text
route (app/)  →  feature component  →  feature hook  →  API client  →  /api/v1
                                                                         ↑ MSW in mock mode
```

Each layer calls only the next. The folder layout is in CLAUDE.md section 6.

### 2.2 Routes (accepted, D-28)

| Route | Screen |
| --- | --- |
| `/sign-in`, `/sign-up`, `/forgot-password`, `/reset-password`, `/verify-email` | Authentication |
| `/library` | Home: all shelves |
| `/shelves/[shelfId]` | Books on a shelf |
| `/documents/[documentId]?page=12` | Viewer; `page` makes citations linkable |
| `/search?q=` | Books from every shelf whose name matches (FR-021) |
| `/notes` | Short notes |
| `/account` | Name, usage, data download, sign out, account deletion |

Chat has no route. The panel lives in the signed-in layout, so a conversation survives navigation.

### 2.3 Layout

| Situation | Large screen | Small screen |
| --- | --- | --- |
| Library | Shelf sidebar always visible | Shelf navigation always reachable |
| Document open | Full page width | Full width |
| Chat open | Right half | Full-screen sheet |
| Document and chat open | Document left, chat right, draggable divider | Chat sheet over the document |

The chat launcher sits at the bottom right.

### 2.4 State

| State | Home | Examples |
| --- | --- | --- |
| Server data | TanStack Query | shelves, documents, highlights, chats |
| Shared UI state | Zustand | chat open, split ratio, selected mentions |
| Location | URL | shelf, document, page |
| Forms | React Hook Form + Zod | sign-in, rename |
| Streaming answer | Chat feature state, one per conversation; becomes query data when complete | partial text, the question being typed |

- Query keys come from one factory per feature.
- Moves, highlights and bookmarks update optimistically and roll back on failure. Deletes, and edits that can be refused with a message beside a field (shelf rename), wait for the server (D-29).
- While a document is processing, poll its status. Stop at ready or failed (FR-052).

### 2.5 Mock layer

Built in FE-2. Code lives in `apps/web/src/mocks/`; `contracts/openapi.yaml` and `packages/api-types` hold the contract and its generated types.

- The generated types are used by the client (`openapi-fetch`, D-26) and by the mock handlers' tests. `NEXT_PUBLIC_API_MODE` selects mock or real mode (D-07); unset means mock.
- In mock mode `AppProviders` starts the MSW service worker and renders nothing until it is ready, so no request goes out unanswered. A lint rule keeps every other file from importing mock code.
- The mock database is one JSON record in IndexedDB; uploaded files are stored beside it as blobs (D-22). A reload keeps everything; reset restores the samples.
- Document processing is simulated by time: a document stays "Reading" for a few seconds, then becomes Ready (or Failed if the file name contains "fail" or "corrupt"). Status is worked out when read, so it is correct after a reload (FR-052).
- Uploaded PDFs display as themselves. Other formats display a prepared sample PDF, because conversion is backend work. The UI must not imply the file was really converted. The sample PDFs are generated at runtime from text written for this project.
- Mock answers are scripted from a few sample passages. They show the interface (mentions, citations, "not found", stop, regenerate), not answer quality, and say so for uploaded files.
- **Steering the mock.** In the browser console, `window.__kbMock` offers `reset()`, `setLatency()`, `setTokenDelay()`, `setProcessingTime()`, `failNext({ status, code, path? })` (`path` limits it to addresses containing that text, such as `"/mock-storage"`) and `resetControls()`. Phrases in a question trigger scenarios: `[[error]]` (fails mid-answer), `[[disconnect]]` (drops without done), `[[notfound]]`, `[[quota]]`, `[[ratelimit]]`, `[[slow]]`, `[[limit]]` (the day's AI allowance is used up). `setModelStatus("healthy" | "moderate" | "low" | "critical" | "busy" | "daily-limit" | "unknown" | "practice")` changes what the AI usage page shows.
- Tests use the same handlers in Node, and check every JSON response against the contract.

Uploads use XMLHttpRequest, because fetch cannot report upload progress. Checked in FE-7: MSW answers uploads through the service worker without reporting progress in between, so in sample mode a file goes from 0% to done; the progress bar itself is tested with a fake request, and real storage will report real progress. Deployment previews run production builds; mock mode works in a production build (tested in FE-2).

## 3. UI design principles

The user is a student or professional with little technical knowledge.

1. **A library, not a file manager.** Shelves and books; plain words.
2. **White, calm, high contrast.** One light theme.
3. **Large and labeled.** Targets at least 44 px; primary icons carry text.
4. **Few choices.** One obvious main action per screen; secondary actions in a menu.
5. **Always know where you are.** Shelves stay visible; the current one is marked.
6. **Safe.** Destructive actions state their consequence. Deleting a shelf names how many books go with it (FR-011).

Shared components: shadcn/ui primitives in `components/ui`; above them one each of page header, empty state, error state, loading skeleton, confirm dialog, status badge and toast. Features compose these rather than restyle them.

Colors, type and spacing are design tokens in `globals.css` (FE-3). Features use token classes (`bg-primary`, `text-muted-foreground`, `bg-shelf-teal-tint`), never one-off values. The owner chose direction A (calm green, Atkinson Hyperlegible) on 9 December 2026 (D-27). Controls are at least 44 px: the shadcn/ui sizes were enlarged and there is no small button. Warning colors, shelf colors and highlight colors are checked for contrast by `src/styles/contrast.test.ts`.

### 3.1 Loading, empty and error states

| Situation | Behavior |
| --- | --- |
| First load | Skeleton shaped like the content |
| Background refresh | Keep showing existing data |
| Action in progress | Disable its control and show progress there |
| Empty | Say what belongs here and offer the action that adds it |
| Field error | Message beside the field |
| Action failed | Toast with retry; input is kept |
| Screen failed to load | Error state with retry; navigation still works |
| Session expired | Go to sign-in, then return to the same place |
| Quota reached | Say which limit and what to do |

Errors arrive as `{ error: { code, message, request_id, details } }`. The UI maps known `code` values to friendly text, with a generic fallback.

| API status | Shown as |
| --- | --- |
| `uploading` | Uploading |
| `processing` | Reading |
| `ready` | Ready |
| `failed` | Failed, with reason and Retry |

## 4. Viewer and highlighting

- react-pdf renders a page canvas and a selectable text layer, with our highlight layer alongside. No third-party highlighter.
- Every format is viewed as a PDF, so there is one viewer (FR-037).
- Render only pages near the viewport, so long documents stay responsive.
- Last page and zoom are saved per document (FR-036).

### 4.1 How the viewer works (D-35)

- Pages are placed by arithmetic, not measured: every page has a reserved box, so the scroll bar is right, a jump to any page lands exactly, and a 300-page book needs no layout work. Pages not yet measured use the size of page 1; each page corrects its own size when drawn.
- Only pages within one screen height of the visible area hold a canvas and text layer; the rest are empty boxes.
- The current page is the one at 24 px below the top edge. A jump leaves 8 px above its page, so rounding in scroll positions can never put a jump on the page before.
- Zoom or resize keeps the same place inside the same page. "Fit to width" follows the width of the scrolling area, so it refits when the assistant opens.
- 100% means a page at its PDF size, one PDF unit per pixel. The saved `zoom` is the scale in use; with `fit_width` the mode wins on the next visit.
- The reading state is saved 800 ms after the reader stops and once more on leaving. Nothing is saved until the start page is in place, so a visit never overwrites the saved place with page 1.
- react-pdf is used with `suspense={false}`. With its default, a damaged file throws to the page's error screen instead of calling `onLoadError`.
- Highlights (R06): `src/features/viewer/highlight-coords.ts` turns the rectangles of a selection into fractions of the page box; drawing them is a matter of percentages. Playwright confirms they stay on their text at 50%, 100% and 200% zoom, after a resize and on pages turned 90, 180 and 270 degrees.

A highlight stores its page and rectangles relative to page size, so it is correct at any zoom:

```json
{ "page": 12, "color": "yellow", "text_excerpt": "movement of water",
  "rects": [{ "x": 0.12, "y": 0.34, "w": 0.30, "h": 0.02 }], "note": "Exam question" }
```

1. On selection, read the client rectangles and group them by page.
2. Divide by the rendered page's width and height.
3. Merge rectangles on the same line; drop empty ones.
4. Draw as percentages of the page box.

A selection across pages becomes one highlight per page (P-03). Test at several zoom levels and on rotated pages (risk R06). Scanned pages have no text to select, so highlighting them depends on OCR producing a text layer (Q-09).

### 4.2 Highlights, bookmarks and notes (D-37)

- Selected text shows the highlight choices over the toolbar, never over the pages, so the text stays visible. A selection over two pages makes one highlight on each (D-36).
- The highlight layer never catches the pointer, so text under it can still be selected. A click on a page is matched to a highlight, which opens in the panel. The keyboard and screen readers use the panel's list.
- "My marks" sits beside the pages when the viewer is at least 900 px wide, and over them otherwise.
- Highlights and bookmarks change on screen at once and roll back on failure (D-29). Notes wait for the server.
- Unfinished notes are kept in memory while the book is open, not stored, so nothing reaches the next person who signs in.
- Limits: a highlight is made from a text selection (mouse, touch, or the browser's caret browsing); there is no other keyboard way to select text. Scanned pages have no text to select (Q-09). A bookmark's label can be shown but not yet written.

## 5. API communication

REST + JSON under `/api/v1`, with SSE for answers. `Authorization: Bearer <token>`. Lists return `{ items, next_cursor }`. Another user's resource returns 404.

| Area | Endpoints |
| --- | --- |
| Account | `GET, PATCH, DELETE /me`; `GET /me/export`; `GET /health` (public) |
| Shelves | `GET, POST /shelves`; `PATCH, DELETE /shelves/{id}` |
| Documents | `GET /shelves/{id}/documents`; `POST /documents/upload-url`; `GET, PATCH, DELETE /documents/{id}`; `POST /documents/{id}/complete`, `/retry`; `GET /documents/{id}/view-url`, `/download-url`; `GET /search` (name search across the library; also lists documents for the mention picker) |
| Annotations | `GET, POST /documents/{id}/highlights`, `/bookmarks`; `PATCH, DELETE /highlights/{id}`; `DELETE /bookmarks/{id}`; `GET, POST /notes`; `PATCH, DELETE /notes/{id}`; `GET, PUT /documents/{id}/reading-state` |
| Chat | `GET, POST /chats`; `PATCH, DELETE /chats/{id}`; `GET, POST /chats/{id}/messages`; `POST /chats/{id}/messages/{id}/stop`, `/regenerate` |

Initial limits, all adjustable: 60 requests a minute; 10 chat messages a minute and about 100 a day; 50 MB per file; about 1 GB per user.

`contracts/openapi.yaml` is the source of truth for fields, errors and examples; this table only lists the endpoints. Every endpoint can also answer 429 or 5xx with the standard error body.

## 6. Upload and processing

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant S as R2
  participant W as Worker
  B->>A: POST /documents/upload-url
  A-->>B: document + signed PUT URL
  B->>S: PUT file
  B->>A: POST /documents/{id}/complete
  A->>W: queue job
  W->>S: read original, write PDF
  W->>W: extract or OCR, chunk, embed
  W->>A: chunks saved, status ready
  B->>A: poll GET /documents/{id}
```

- The browser checks type and size first for quick feedback; the server checks again, including file signature.
- Chunks are about 500–1,000 tokens with overlap and keep page numbers for citations.
- Three automatic attempts, then Failed until the user retries. The original is never lost (NFR-007).
- Conversion runs as non-root with macros disabled and CPU, memory and time limits.

## 7. Retrieval and answers

1. Rewrite a follow-up into a standalone question using recent history.
2. Search only this user's chunks, two ways: vector similarity and full-text.
3. If documents are mentioned, search only those.
4. Merge with reciprocal rank fusion; reranking is optional.
5. Send the passages to the model, delimited and labeled as data. The model has no tools.
6. Stream the answer. Save text, citations and token usage.

If the passages do not contain the answer, the assistant says so (FR-043). The LLM, embedder, storage and queue sit behind interfaces.

## 8. Chat streaming

The client uses `fetch`, not `EventSource`, because the request is a POST with headers.

| Event | Data | Client action |
| --- | --- | --- |
| `start` | `{ message_id, user_message_id }` | Remember the id, needed to stop |
| `token` | `{ text }` | Append |
| `citation` | `{ index, document_id, document_name, document_available, page, quote }` | Add a source; `index` matches the `[1]` marker in the text |
| `done` | `{ message_id, tokens_in, tokens_out, incomplete }` | Finalize; refresh messages |
| `error` | `{ code, message }` | Keep partial text; offer retry |

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Waiting: send
  Waiting --> Streaming: first token
  Waiting --> Failed: error
  Waiting --> Stopped: stop
  Streaming --> Idle: done
  Streaming --> Stopped: stop
  Streaming --> Failed: error or lost connection
  Stopped --> Idle
  Failed --> Waiting: retry
```

- The parser handles events split across network chunks, multi-byte characters and unknown event types. It is a pure function with its own tests.
- A stream that ends without `done` counts as failed.
- If generation fails or the connection is lost after `start`, the server saves what was written as incomplete (D-39).
- A question refused before streaming (quota, rate limit) is not saved; the client puts it back in the box.
- The answer being written is held outside the panel, so closing the panel or following a source does not lose it. It is dropped when the session ends.
- Each conversation has its own answer in progress, typed question and error. Switching conversations or closing the panel stops nothing; deleting a conversation stops its answer (D-40).
- Stop pressed before `start` is remembered and sent once the id is known, so the question is not asked twice. Pressed a second time, it closes the connection.
- Stop calls the stop endpoint (or aborts the request); the server saves the partial answer as incomplete. After the stop endpoint, the stream ends with `done` and `incomplete: true`.
- Regenerate replaces the last answer only, and streams a new one with a new `message_id`.
- Batch token updates so long answers do not re-render on every token. Auto-scroll only if the reader is already at the bottom.
- Screen readers hear the finished answer, not each token.

## 9. Backend architecture

Planned only. Modules: auth, shelves, documents, ingestion, retrieval, chat, annotations, usage.

```text
router (HTTP only)  →  service (rules)  →  repository (SQL)
                             ↓
                  provider interfaces: LLM, embedder, storage, queue
```

The API is async. Conversion and OCR run only in the worker. Configuration is validated at startup.

### 9.1 What BE-1 built (`apps/api/`)

- **Layout:** `src/kb_api/` holds `main.py` (the app factory), `config.py`, `errors.py`, `middleware.py`, `request_context.py`, `logging_setup.py` and `routers/`. Start it with `uvicorn --app-dir src --factory kb_api.main:create_app`; the factory means nothing is read from the environment until the server starts.
- **Settings:** read once from `KB_` environment variables (a local `.env` also works). A missing or invalid one stops startup with a message that names it, never its value. Only what exists today is required: the database address (`KB_DATABASE_URL`, held as a secret, not used until BE-2), the allowed web addresses (`KB_CORS_ORIGINS`, exact addresses, no `*`) and `KB_LOG_LEVEL`. Each later phase adds the settings it needs.
- **Errors:** every failure has the contract's body, `{"error": {code, message, request_id, details?}}`. Code raises `ApiError(status, code, message, details)`. Invalid input is 422 `validation_error`, with the names of the fields at fault and never what was sent. A crash is 500 `internal_error`, with no detail.
- **Request ids:** each request gets an id (a plain `X-Request-ID` from the caller is kept, anything odd is replaced). It is in the response header, the error body and every log line.
- **Logs:** one JSON line per request (method, path without the query, status, time) and per crash (the error type and place, never its message). No bodies, tokens or document text. HTTP client libraries are held to warnings because they log whole addresses.
- **Stack:** `compose.yaml` runs the API, PostgreSQL 16 with pgvector and Valkey; `docker compose up --build` starts all three. The API does not use the database or Valkey yet.
- **Checks:** Ruff (lint and format), mypy in strict mode and pytest, in `.github/workflows/api-ci.yml`, which also starts the stack.

### 9.2 What BE-3 built (`apps/api/src/kb_api/auth/`)

- **`keys.py`:** fetches the project's public keys, keeps them five minutes, fetches again for a key it does not know (at most once in 30 seconds, so made-up key names cannot make the server fetch over and over), and stops trusting its keys after an hour without a successful fetch. Only https (or a local test server) is fetched, redirects are refused, and the answer is capped at 64 KB.
- **`tokens.py`:** the checks in D-51. An expired token answers 401 `token_expired`; every other bad token 401 `token_invalid`, with `WWW-Authenticate: Bearer`; no token 401 `token_missing`; keys that cannot be fetched at all 503 `provider_unavailable`. Errors never repeat the token.
- **`ratelimit.py`:** D-52.
- **`dependencies.py`:** `CurrentUser` is the signed-in person. `UserDb` is a database session for them (D-49) that also creates their profile on their first request. Use `UserDb`, never `Depends(user_db)` alone: with FastAPI's default a failed commit happens after the person was told it worked, and a test proves it.
- **Nothing is public by accident:** a test reads the OpenAPI file and fails if any route except the health check lacks the Bearer requirement. Swagger shows an Authorize button.
- Not here, because they need endpoints that do not exist yet: other people's resources answering 404 (BE-4 onwards), and the contract's `GET /me` (BE-9). The sign-in screens work against Supabase without any API endpoint.

- **Known limits, for BE-10 and the owner** (from the independent security review): (1) a token stays valid until it expires, by default an hour, even after sign-out or a password reset, because the API does not ask Supabase about sessions; shorten the token lifetime in Supabase if that is too long. (2) Behind a hosting platform's proxy, every visitor may look like one address, so the per-address limit could be shared: BE-10 must set which proxy addresses to trust (`--forwarded-allow-ips`, never `*`). (3) `/docs` and `/openapi.json` are open in every environment: close them in production. (4) Keep email confirmation switched on in Supabase, otherwise the sign-up answer reveals whether an address has an account. (5) The person's display name is theirs to edit, so it is cleaned of control characters and never used to decide access. (6) The app role can change `profiles.storage_used_bytes`: review before the upload quota work in BE-4.

### 9.3 What BE-4 built (`apps/api/src/kb_api/library/`, `storage/`)

- **Endpoints:** every shelf and document operation in the contract except the account, annotation, note, reading-state and chat ones (a test lists what is still missing, and compares fields, status codes and allowed values with `contracts/openapi.yaml`).
- **Stub reader (replaced in BE-5, see 9.4):** `ingestion_stub.py` only moves a book from `processing` to `ready` right after the response. It does not read pages or text, so `page_count` stays empty. Only a PDF has a view link for now: Word, Excel, PowerPoint, text and Markdown books answer "still being prepared" until BE-5 converts them. A restart at the wrong moment can leave a book in `processing`: BE-5 replaces the stub with a queue.
- **Known limits, for the owner and BE-5 to BE-10:** (1) An upload link outlives its book for up to 10 minutes: a person could delete a book and still upload to the old link, leaving a stray file under `staging/` that no quota counts. The bucket needs a rule that expires `staging/` after a day (R2 supports prefix rules); do this in the BE-10 setup. Files cannot change after they are checked, but the reader in BE-5 must treat them as untrusted anyway, and downloads are always sent as attachments with the checked type. PDF headers are accepted anywhere in the first 1,024 bytes, so a file can be both a PDF and something else: never serve files from the app's own address, only from the storage service. (2) A book abandoned in `uploading` keeps its space reserved until the person deletes it; a sweep of old uploads needs a maintenance role that is not limited to one person's rows, which belongs with the worker (BE-5). (2b) There is no limit on how many shelves or unfinished books a person may have yet. (3) The bucket needs a CORS rule allowing `PUT` from the web address, and its access key must be limited to that bucket: both are set up in R2 by hand and belong in the BE-10 deployment checklist. (4) That R2 enforces the signed type and size was not tried; SeaweedFS was. (5) Chat messages that cited a deleted book switch their citation to "no longer available" in BE-8, when chat exists. (6) The 404 for another person's book or shelf comes from row-level security; every endpoint has a test for it.

### 9.4 What BE-5 built (`apps/api/src/kb_api/ingestion/`)

- **Flow:** `complete` (or `retry`) saves the book as `processing` and, after the answer is sent, puts a job on the `ingestion` queue. The worker (`python -m kb_api.ingestion.worker`) takes it, reads the file from storage, and in one step saves the passages and marks the book `ready`. If the queue is down, the book is marked failed with "press Try again" instead of waiting forever.
- **Formats:** a PDF is read as it is and its original is also what the viewer shows. Word, Excel, PowerPoint, text and Markdown go through LibreOffice to a PDF, kept as `<user>/<book>/view.pdf` and shown by the viewer; the original is kept untouched. Markdown and text are shown as plain text pages (Markdown is not rendered).
- **Page numbers:** text is taken page by page and a passage never crosses a page, so a citation's page is the page the text is on (about 3,000 characters per passage, 400 shared with the next one on the same page, cut at word boundaries).
- **Friendly failures** (the original is always kept, and the reason is plain words, never a code): damaged file, scan or no text, too many pages (1,000), too much text (5 million characters), a file that is not what its name says, a file that is too complicated or too slow to open, and a temporary storage problem (after the tries are used up). A book that cannot be read is not retried; only a problem outside the book is, after 15 and 60 seconds.
- **Limits for hostile files:** (1) PDFium (the reader) was probed with empty, garbage, truncated, self-referencing and fake-count files and rejected all of them cleanly; (2) Word, Excel and PowerPoint files are checked as zip files before LibreOffice sees them: at most 10,000 parts, 500 MB unpacked, a 200 to 1 squeeze ratio, no password protection, and the part that proves the type must exist; (3) each conversion runs in its own temporary folder and profile, with an environment that holds none of our secrets, its own process group killed at the time limit (and everything it started), and, on Linux, limits on CPU time and output size; (4) the worker container has a memory limit (2 GB), a process limit, no added capabilities and no open port; (5) the job itself has a time limit, and RQ runs each job in a fresh child process, so a crash or a hang cannot take the worker down.
- **Known limits, for the owner:** (0) Since BE-6 a book is `ready` only after its passages have vectors (section 9.5). (1) LibreOffice opens untrusted files and is a large program with a history of flaws: keep the image updated, and on the real host run the worker on its own network with no route to the database admin or other services except Valkey, the database and storage (compose does not isolate the network). (2) The zip check is shallow: it proves a file looks like a Word, Excel or PowerPoint file, not that it is one. (3) The `libreoffice` tests need the real program: run `docker compose run --rm worker-test`. They cannot run on Windows. (4) A scan is not read: OCR is not part of BE-5. (5) Spreadsheets with very wide sheets can produce many pages; the page limit then fails the book with a plain message. (6) Security review of BE-5 (no critical findings). Fixed: each type is opened with a fixed LibreOffice input filter, so a ".txt" that is really HTML or XML is shown as text and its links are not followed (tested in the worker image); SQL parameters are hidden from errors and logs; the conversion limit must be shorter than the job limit; the worker container is read-only with a small temporary folder and CPU and swap limits; downgrading migration 0002 marks the affected books failed so "Try again" reads them again. **Still open, for BE-10 and the owner:** (a) LibreOffice can still reach the network and the worker's environment through links inside real Word or Excel files (external relationships, `INCLUDETEXT`, `WEBSERVICE`) if it follows them: not proven either way, and compose does not cut the worker's network; in production run the worker on a network that reaches only Valkey, the database and storage, and block cloud metadata addresses. (b) Valkey is trusted at the level of running code in the worker (RQ jobs are pickled), so it needs a password and a private network. (c) PDFium reads PDFs inside the process that holds the database and storage keys, with no memory limit; moving it into a restricted child process is the next hardening step. (d) One worker reads one book at a time and a person can press Try again without limit: add per-person limits and fair scheduling. (e) The zip check trusts the sizes a file declares about itself and does not look inside embedded archives; the memory limit and time limit contain the damage, disk does not. (f) A killed worker can leave `view.pdf` or a temporary folder behind for a book that was deleted at the same moment. (7) The worker uses the database as the app's role: row-level security applies, and each job sets the person it works for.

### 9.5 What BE-6 built (`apps/api/src/kb_api/embeddings/`, `ingestion/embedding.py`, `ingestion/reembed.py`)

- **Flow:** after the passages are saved, `embed_pending` takes the passages with no vector (or a vector from another model), 20 at a time, asks the model, saves the vectors, and repeats; then the book is marked `ready`. A retry after a failure finds the passages already saved and goes straight to the missing vectors, without reading the file again.
- **Providers:** `FakeEmbedder` (words that two texts share make their vectors close, so search tests can find the right passage; model name `fake-hash-768`) and `GeminiEmbedder`. Both return one vector per text, in order; anything of the wrong number or size is refused before it is saved.
- **Gemini client, what is and is not known:** it follows Google's embeddings guide (POST `/v1beta/models/gemini-embedding-2:embedContent`, key in the `x-goog-api-key` header, `output_dimensionality` 768, the vector at `embedding.values`). The guide does **not** document a batch response shape, the error body, or the 429 and 503 behaviour, so the client makes one request per text and treats 408, 429 and 5xx as "busy" and any other refusal as final, reading `Retry-After` if present. It was tested only against a local stand-in server. **Before real use:** run it once with a test key and a few test files and check the first real answers, the limits (the free tier allows few requests), and the speed (about 100 requests for a 50-page book, 4 at a time).
- **Re-embedding:** `python -m kb_api.ingestion.reembed [--dry-run] [--limit N]` lists books with another model's vectors using the table owner's login (it must be allowed to bypass row-level security, as Supabase's `postgres` role is) and queues one job per book; the job re-embeds in batches and the book stays ready and searchable throughout.
- **Known limits, for the owner:** (1) Nothing here has talked to Google. (2) The fake provider must never be used for real books: that is why the setting has no default, and DESIGN.md P-10 and P-13 must be decided before a key is added. (3) Search (BE-7) must ignore passages with no vector, which exist while a book is `processing`, and should prefer passages whose model matches the one used for the question while a re-embed is running. (4) Tokens and cost are not recorded: the REST answer does not report them; BE-8 (usage) decides whether to estimate. (5) A passage is sent with the book's name as its title, so the name goes to the model with the text. (6) Security review of BE-6 (no critical or high findings). Fixed: embedding has its own time budget inside the job's (30 seconds are kept free), no wait or call may pass it, and running out of time saves what is done and ends the try as "busy", never as "too big"; a failing request cancels the ones waiting; redirects are never followed and look-alike addresses are refused, so the key cannot be sent elsewhere; a refused or withdrawn key (401, 403) makes books wait instead of failing for good; a blank key counts as missing; running the re-embed command twice queues each book once; a warning is logged when the fake model is used. **Still open:** (a) no limit on embedding per person, so one account uploading many large books can use the shared key's quota: BE-8 should add a daily limit and an alert on rate limiting; (b) a book of five million characters needs about 1,900 requests and several tries, so it may need the person to press Try again, which carries on where it stopped; (c) the API process holds the Gemini key although it does not embed yet, as it already holds the database and storage keys; split the settings when the API starts to embed queries (BE-7); (d) `reembed` needs a login that can bypass row-level security: prefer a dedicated read-only role.

### 9.6 What BE-7 built (`apps/api/src/kb_api/rag/`)

- **Pieces:** `retrieval.py` (the two searches, fusion, scope), `prompt.py` (the words sent; passages are wrapped, marked as data and cannot close their wrapper), `citations.py` (marker checks, quotes), `service.py` (`RagService.answer`: rewrite, find, ask, stream, check), `evaluation.py` (the scores), `fake_model.py` and `gemini_model.py` (the answering models), `factory.py`. BE-8 put it behind the chat API (section 9.7).
- **Events:** `Token` pieces as the model writes them, then one `Finished` holding the checked text, the citations (number, book, page, a quote of up to 200 characters), whether it was "not found", and the made-up numbers that were removed. `Finished.content` replaces what was streamed. If the model or the connection fails midway an error is raised after the tokens already seen, so BE-8 can keep them as an incomplete answer.
- **Search details:** `hnsw.ef_search = 100` and relaxed iterative scan are set for each search (D-50). Word search builds its query only from letters and digits, so a question cannot act as query syntax. Vectors from different models never mix, so during a re-embed a book still answers (word search covers passages not yet re-embedded).
- **Gemini answer client, what is and is not known:** it follows the generateContent reference (`streamGenerateContent?alt=sse`, `systemInstruction`, `contents`, text in `candidates[0].content.parts[].text`) with the key in a header. Google's pages **do not document** the error body, 429 and 503 behaviour, the end of the stream, or whether generateContent accepts the header (its examples put the key in the address, which the project forbids), and the main guide now describes a different Interactions API. It was only tested against a local stand-in server and **will probably need adjusting at the first real run**. Both Gemini clients are untested against Google.
- **Evaluation:** `tests/rag/corpus.py` is a small library made for this project (four books, 17 answerable and 4 unanswerable questions, one page that gives orders). With the stand-in models it scores 95%: this proves the pipeline, not answer quality. The real measure needs the owner's test questions and real books (PLAN.md BE-7), run with a key.
- **Known limits, for the owner:** (1) Quality with real models is unmeasured. (2) Tables are hard (BE-0): a table's numbers may need their own handling. (3) Passages are sent with their text only: not the surrounding page, and a long answer spread across pages is not joined. (4) The model is not told which book a passage came from; citations take the name from our database. (5) The answer is cut at 1,024 output tokens and 30,000 characters. (6) Tokens and cost are not recorded (BE-8). (7) Security review of BE-7 (no critical or high findings). Fixed: the question is embedded with one retry and a 15 second limit, so a busy model cannot hold a database connection for minutes; the shelf scope is checked again on the results; the question and the history are cut to size inside the service; the answer stream has a total time limit and oddly shaped chunks are skipped; model names must be plain (letters, digits, dots, dashes) so they cannot change the address; look-alike angle brackets are escaped too. **For BE-8:** (a) run retrieval in its own short database session and close it before streaming the answer, and give the app's database role an idle-in-transaction timeout; (b) reject unknown or foreign mentions with 404 or 422 instead of dropping them, because an empty list searches the whole library; (c) cap the history it passes in. **Still open:** one real citation keeps a whole answer, so a planted instruction in an uploaded document could still steer the words of an answer (the web app already blocks links, images and raw HTML in answers); checking that each sentence is supported by a passage is a possible later step. The Gemini key still reaches the services that only read settings.

### 9.7 What BE-8 built (`apps/api/src/kb_api/chat/`, `routers/chat.py`)

- **Pieces:** `schemas.py` (the contract's shapes), `chats.py` (list, create, rename, delete, read messages), `asking.py` (the three transactions: `begin_question`, `begin_regeneration`, `save_answer`), `generation.py` (the event stream, the list of running answers, stop). `RagService` gained `answer_from` (writing from passages already found, no database) and `partial` (what to keep of a stopped answer). `create_app` takes an optional `rag` for tests.
- **Endpoints:** all nine chat operations of the contract (list, create, rename, delete chats; list messages; ask; stop; write again). Messages come oldest first and chats most recent first, both with cursors.
- **Reload shows the same answer:** the saved text is the checked text. If the checked text differs from what streamed (made-up source numbers removed, or an answer with no real source replaced by the plain sentence), the saved text wins; the web app reloads the messages after `done`.
- **Citations** are saved with the book's name and page but no link to the book, so a deleted book leaves the answer readable; the quote is shown only while the book exists (`document_available`).
- **Not verified:** a real browser reading the stream, a real model, NFR-001 (3 seconds to the first word) with a real model (the test with the stand-in model measures only our own part), stop behind more than one server process, and behind a proxy that buffers (the `X-Accel-Buffering: no` header is sent).
- **Known limits, for the owner:** (1) Stop is per process (D-59). (2) Token numbers are estimates. (3) A shelf chosen when asking is not kept, so writing an answer again searches the mentioned books, else the whole library. (4) Nothing stops two questions running in one chat at once. (5) An answer being written when the person deletes the chat is dropped. (6) No caching (P-16). (7) Security review of BE-8 (no cross-user hole found). Fixed: the question rewrite and embedding now run before any transaction opens; one person may have at most 3 answers being written (429 after that); the quotes of a deleted book are emptied in the database, not only hidden; a save after the person left has a 10 second limit; the model stream is closed as soon as the answer ends; shared error objects no longer collect tracebacks. **Left open:** (a) the answer row exists only when the answer ends, so a question asked while another is still streaming can sort before it, and a client that leaves before the stream starts after a write-again loses the old answer; (b) the Gemini client reads on the shared thread pool, so many slow streams could delay other work: a separate pool or an async client is a later step; (c) the server trusts row-level security, so it must never sign in as a superuser or the table owner (`.env.example` now says so; a startup check is a possible later step); (d) writing an answer again after a mentioned book was deleted searches the whole library.

### 9.8 What BE-9 built (`apps/api/src/kb_api/annotations/`, `account/`, `routers/annotations.py`, `routers/account.py`)

- **Pieces:** `annotations/schemas.py` and `service.py` (highlights, bookmarks, notes, reading state), `account/service.py` (profile, export, deletion), `account/supabase_admin.py` (the optional admin client and `NoAdmin`). `create_app` takes an optional `auth_admin` for tests. With this phase every operation of the contract is built (a test fails if one is missing). Document search (`GET /search`) was built in BE-4.
- **Not verified:** the Supabase admin call against a real Supabase (tested only against a local stand-in server), real sign-in, and a browser use of any of these.
- **Known limits, for the owner:** (1) A sign-in token stays valid until it expires (about an hour) after the account is deleted: one stray request in that time would create a new, empty profile (it holds no data). (2) The export is one answer held in memory; a very large library would make it big (a streamed or background export is a later step). (3) Without the admin key the login stays (D-60). (4) The annotation limits are generous but fixed: 200 rectangles a highlight, 5,000 highlights and 1,000 bookmarks a book, 5,000 notes (409 `limit_reached`). (5) Security review of BE-9 (no critical or high findings). Fixed: for an hour after deleting an account a still-valid token is refused with 401 `account_deleted` instead of creating a new empty profile (migration 0004, table `deleted_accounts`); account deletion locks the profile and looks again for books added meanwhile; export and deletion are limited to 3 a minute; `/me` and the export are `no-store`; a service key with odd characters stops the server at start; any failure of the Supabase call is reported without its text; cursors with huge page numbers are a 422. **Left open:** (a) deletion needs only the word DELETE, not a recent sign-in (a stolen token could delete everything); (b) uploads started before deletion could still write to the staging folder for up to 10 minutes, and no bucket rule expiring `staging/` exists yet (BE-10, R2 setup); (c) the export is built in memory with about four queries per chat, and chats have no count limit; a streamed or background export is a later step; (d) the export leaves out reading state and usage history and is not one consistent snapshot; (e) after deleting, the sign-in refresh token still works when no admin key is set; (f) highlight rectangles are not checked to lie inside the page.

### 9.9 What BE-10 has so far (`docs/`, `scripts/`)

- **Done in the repository:** `docs/runbook.md` (what runs where, settings and secrets, shipping and rollback, backups and restore, what to do when it breaks), `docs/go-live-checklist.md` (decisions, accounts, checks on the real system), `docs/owasp-checklist.md` (a desk check against the OWASP Top 10, with what is left), `docs/user-guide.md`, and **drafts** of `docs/privacy-policy-DRAFT.md` and `docs/terms-DRAFT.md` (not legal advice; they have blanks the owner must fill and cannot be published as they are). `scripts/backup-db.sh`, `restore-db.sh` and `restore-drill.sh` back up, restore into an empty database only, and prove a restore by comparing every table's row count. `KB_API_DOCS=false` switches off `/docs`, `/redoc` and `/openapi.json`.
- **Waiting for the owner** (nothing was created, paid for or deployed): hosting, staging and production (P-17), the web app against the real API and Playwright on staging, Sentry (P-18), the load test (P-19), the deploy pipeline (P-20), the Supabase and R2 setup, the beta and the launch. The go-live checklist lists each one.
- **Verified locally:** `restore-drill.sh` passed on the local stack (every table's row count matched), `restore-db.sh` refused a database that already had tables and restored into an empty one, and `backup-db.sh` made a readable backup. **Not verified:** any step on a real Supabase, R2, Gemini or host, and backups of a database that is not owned by `postgres` (the role must be allowed to read every row).

## 10. Database and vectors

UUID keys, UTC timestamps. Full columns are in `files/5_Database_Design.docx`.

```mermaid
erDiagram
  profiles ||--o{ shelves : has
  profiles ||--o{ documents : has
  profiles ||--o{ chats : has
  profiles ||--o{ notes : has
  profiles ||--o{ usage_events : has
  shelves ||--o{ documents : holds
  documents ||--o{ document_chunks : has
  documents ||--o{ ingestion_jobs : has
  documents ||--o{ highlights : has
  documents ||--o{ bookmarks : has
  documents |o--o{ notes : has
  chats ||--o{ messages : has
  messages ||--o{ message_mentions : has
  documents ||--o{ message_mentions : in
```

- Embeddings are `vector(768)` with an HNSW cosine index. Each chunk records its embedding model, so documents can be re-embedded.
- A GIN index on a `tsvector` column serves keyword search.
- Deletes cascade; the API or worker removes the stored files.
- Alembic manages the schema. Migrations stay compatible with the previous release so a rollback is safe.

### 10.1 What BE-2 built, and where it differs from the specification

The tables, indexes and policies are in `apps/api/migrations/versions/0001_initial_schema.py`, and the matching models in `apps/api/src/kb_api/db/models.py`. A test fails if the two disagree, and another migrates up, down and up again.

| Difference from `files/5_Database_Design.docx` | Why |
| --- | --- |
| New table `reading_states` (document, person, last page, zoom, zoom mode) | The contract's reading state (D-25) has no table in the specification |
| Shelf `color` and `icon` are required | The contract's `Shelf` always has both |
| Messages have an `incomplete` flag | D-39 |
| Citations are kept in the message as JSON, with no link to the book | A deleted book leaves answers readable (D-23). The API clears the quote when it deletes the book (BE-4) |
| `profiles.id` has no link to the sign-in service's users | BE-3 decides how people sign in |
| No `pgcrypto`; `gen_random_uuid()` is built into PostgreSQL 16 | Fewer extensions |
| Rows that name a book also name its owner, as a foreign key on the pair | A row cannot point at another person's book, even with the right owner id |
| Unique shelf name per person ignores capitals; chunk order is unique per book; extra indexes for lists (shelves by position, books and notes by newest, chats by recent use) | Contract rules and cursor lists |
| Keyword search uses the `english` dictionary | As in the spike; other languages are an open point for BE-6 |

Not done yet: searching book names by part of a word (needs the `pg_trgm` extension), the quota queries, and removing stored files when a book is deleted. Each belongs to the phase that first needs it.

## 11. Security

- **Ownership:** the user ID comes from the token, never the request body. The API filters by it, and row-level security checks again (D-49): the server's database role cannot skip the policies.
- **Files:** private bucket, short-lived signed URLs, type allow-list. Uploads are never executed or rendered as HTML.
- **AI:** document text is untrusted; retrieval is limited to the user's data; quotas cap cost.
- **Web:** CSP, CORS allow-list, sanitized Markdown.
- **Logs:** never contain document text, prompts or tokens.

Mock sign-in is not security: until the backend exists, the prototype must hold no real private documents.

## 12. Accessibility

Target WCAG 2.1 AA (NFR-006).

- Everything works by keyboard, including the split divider, mention picker, highlight menu and dialogs.
- Focus moves into dialogs and the chat panel when they open, and returns when they close.
- Highlight colors have names, and highlights are also listed as text.
- Status changes are announced. `prefers-reduced-motion` is respected.
- Layouts work at 200% browser zoom and at 320 px wide. With little height (under 560 px, the `short:` style variant) the assistant and book tools tighten up, and the book screen drops the small-screen top bar.
- Card grids follow the width they are given, not the window, so they stay readable beside the assistant.

## 13. Confirmed decisions

| ID | Decision | Why |
| --- | --- | --- |
| D-01 | Finish the frontend before the backend; backend needs separate approval | Owner's rule. Raises rework risk (R01); the contract and realistic mocks reduce it |
| D-02 | Next.js App Router rather than Vite | Routing, layouts, simple Vercel deployment |
| D-03 | FastAPI rather than Node | Better document and OCR libraries |
| D-04 | Modular monolith + worker; no microservices or Kubernetes | Unnecessary at this scale |
| D-05 | View every format as PDF | One viewer, one highlight model |
| D-06 | OpenAPI contract is the only source of API types | Prevents mock, client and server drifting apart |
| D-07 | Mock at the network with MSW, switched by environment variable | Application code stays unchanged when the backend arrives |
| D-08 | Fetch API data in the browser, not in Server Components | Browser MSW cannot intercept server-side requests; data is private per user anyway. Follows from D-07 |
| D-09 | TanStack Query for server data, Zustand for UI state | No duplicate copies to keep in step |
| D-10 | Relative highlight coordinates | Correct at any zoom |
| D-11 | SSE rather than WebSockets | One-way stream over plain HTTP |
| D-12 | Hybrid search in PostgreSQL | Better exact-term recall; no separate vector database |
| D-13 | Direct-to-storage uploads | Saves API memory and bandwidth |
| D-14 | Provider interface, Gemini by default | Models and free tiers change (R03) |
| D-15 | Monorepo: pnpm + Turborepo | Shared contract and tooling |
| D-16 | Light theme, web only for version 1 | Owner's requirement and agreed scope |
| D-17 | The nine specifications in `files/` are the approved baseline, with the corrections in this document | Owner decision, 9 December 2026 |
| D-18 | The owner creates and manages the Git and GitHub repository; agents never commit or push. `~$*` Word lock files are git-ignored | Owner decision, 9 December 2026 |
| D-19 | GitHub Actions web CI starts in FE-1. No deployment (Vercel or otherwise) without separate approval | Owner decision, 9 December 2026 |
| D-20 | License policy in CLAUDE.md section 9 | Owner decision, 9 December 2026 |
| D-21 | With no mentions, chat searches the whole library; the request may carry a `shelf_id` to search one shelf (Q-06) | Matches FR-049; the UI will offer "This shelf only" |
| D-22 | The mock database lives in IndexedDB, with uploaded files as blobs (P-02) | Uploaded PDFs are too large for localStorage and must survive a reload |
| D-23 | When a document is deleted, chat messages stay; their citations become `document_available: false` and lose the quote (Q-07) | Keeps history readable; the UI shows "Book deleted" |
| D-24 | Data export is in version 1: `GET /me/export` returns everything as JSON, and Account gets a "Download my data" button (Q-08) | NFR-004 is a Must |
| D-25 | Contract gaps closed in `openapi.yaml` (Q-05): a `start` event carries the message id for stop; `POST .../regenerate`; reading state has `last_page`, `zoom`, `zoom_mode`; messages have `incomplete`; `GET /search` lists documents across shelves; citations have an `index` for `[1]` markers; shelf colors and icons are palette keys; list endpoints answer 422 for a bad `limit` or `cursor` | Found while writing the contract |
| D-26 | `openapi-typescript` generates types; `openapi-fetch` is the client (P-04). The generated file is committed and CI fails if it is out of date | Small, no hand-written client, no drift |
| D-27 | Visual direction A, "Reading Room": calm green (`#0b6e5f`), Atkinson Hyperlegible, 0.75 rem radius (was Q-11) | Owner's choice after comparing three options; chosen for legibility and a calm, library feel |
| D-28 | Route map in section 2.2 (was P-01). `/` redirects to `/library` | Recommended in DESIGN; accepted under the owner's "go with your recommendations" and the FE-4 authorization |
| D-29 | shadcn/ui resizable panels for the split view (was P-05). Move shelves up or down from a menu, not by dragging | The divider is keyboard operable; menu moves work for everyone and need no drag handling. Rename and recolor wait for the server (a duplicate name is an expected failure); moves show at once and roll back on failure |
| D-30 | Auth behind one small adapter (was P-08): `lib/auth/adapter.ts` is the interface, `src/mocks/auth` the sample implementation, and a Supabase implementation replaces it later. Email confirmation and password reset use a 6-number code the person types, not a link | No token ever appears in a URL (CLAUDE.md section 10); the same screens work with Supabase's one-time codes. Accepted under the owner's "go with your recommendations" |
| D-31 | Sample mode: one library per account (the sample reader has the sample books, new accounts start empty), code `123456`, sample reader `reader@example.com` with a published password, sessions last 8 hours and are kept in `localStorage`. The mock does not check tokens; `window.__kbMock.failNext({ status: 401, code: "unauthorized" })` simulates an ended session | Lets every flow and empty state be tried. Real session storage is decided with the backend (Q-15) |
| D-32 | Book search is by name only, and lives in a box at the top of the sidebar that opens `/search`. A shelf has its own name filter above its books. Searching inside document text (FR-027) stays out until the owner asks | FR-021 to FR-024 are Must; FR-027 is Could. One search box everywhere is easiest to find |
| D-33 | A shelf's books poll the list every 2 seconds while any is uploading or being read, then stop (FR-052). Edits and deletes wait for the server and refresh every list, because they change shelf counts and chat citations | Simple and always correct; the cost is one extra request after each change |
| D-34 | Uploads: each file is checked in the browser first (kind, empty, size, storage left counted across the batch); up to three are sent at a time; the server's checks still apply and its refusal is explained. A failed or cancelled upload deletes its half-made record. Upload state lives in a Zustand store outside the window, so closing it does not stop anything; reloading does, and the leftover book says its upload did not finish. A file type is judged by its ending (PDF, DOCX, XLSX, PPTX, TXT, MD) | Matches the contract's allow-list; keeps one bad file from blocking others (FR-020, FR-025). Resuming across a reload needs backend support and is not attempted |
| D-35 | The viewer: page boxes placed by arithmetic and only nearby pages drawn; the reading state saved after 800 ms of rest and on leaving; a `?page=` link beats the remembered page; 100% is the PDF's own size; react-pdf without suspense so damaged files show a friendly message; the book fills the page, so the app frame drops its padding and width limit on `/documents/*` (FR-030, FR-031, FR-036, FR-037, FR-041; R06) | Smooth long documents and one place for every format. Details in section 4.1 |
| D-36 | A selection across pages becomes one highlight per page (was P-03; recorded under the owner's earlier "go with your recommendations") | A highlight stores one page |
| D-38 | Answers are Markdown (`react-markdown`), without raw HTML, links or images (was P-06; recorded under the owner's earlier "go with your recommendations") | Safe, readable lists and headings. An answer quotes the person's documents, so text in a document must not be able to make the page load or link to anything |
| D-39 | A failed or cut-off answer is saved as incomplete (possibly empty), so it can always be written again | Without it there is no answer to regenerate after an error, and asking again would store the question twice |
| D-40 | Several conversations can be answering at once, each kept apart. A new conversation is created on the server with its first question, so no empty ones are left. If that question is refused, the conversation is removed again; unsent text comes back under "New chat". The most recently used one opens first (FR-042) | "Never mix, lose nothing" without blocking the person while an answer is written |
| D-37 | Marks: choices shown over the toolbar; a "My marks" panel beside or over the book; `/notes` for every note; details in section 4.2 (FR-032 to FR-035) | Never hides the text being marked, and every mark can be reached without the pointer |
| D-41 | First-use guide: a three-step checklist on the library screen (shelf, book, question), ticked from the library's own data. It goes for good once all three are done or it is hidden, remembered per person on the device | NFR-005; no overlay or tour to get past, and nothing shown to someone who already knows the app |
| D-42 | Browser tests run in Chromium, Firefox and WebKit. Firefox leaves the getting-started guide out of one accessibility scan, which crashes it (cause unknown). WebKit tests use a saved temporary profile, because Playwright's throwaway one cannot store files; Firefox and WebKit get longer time limits | NFR-010 |
| D-43 | The API contract is frozen at 1.0.0 (FE-13). A change needs the owner's approval and a new version, with types, mock and tests changed together | The backend is built to it |
| D-44 | Books show a file-type icon, not a cover picture, in version 1 (accepted at sign-off; the SRS says "grid of covers") | Covers need the backend to draw page 1 and a new contract field |
| D-45 | The risk spike is the first backend phase, BE-0 (was P-09). Its code is throwaway, in `spikes/be-0/` | The frontend had to be finished first (D-01) |
| D-46 | No PyMuPDF (was Q-03). The spike compares `pypdfium2` and `pypdf` | PyMuPDF is AGPL or commercial |
| D-47 | Backend tools (was P-12, decided 16 December 2026): Valkey instead of Redis, RQ instead of ARQ, `pypdfium2` for PDF text, and a test-only S3 server (moto or SeaweedFS, chosen in BE-4) instead of MinIO | Redis 8 is RSAL, SSPL or AGPL; ARQ gets maintenance fixes only; MinIO is AGPL and archived. `pypdfium2` read 133 pages in 0.5 s against 4.4 s for `pypdf` |
| D-48 | The database driver is `asyncpg` (Apache-2.0), not `psycopg` (LGPL) (was P-14, decided 16 December 2026) | Needs no licence exception, and the spike used it. The stack list in `CLAUDE.md` is updated to match |
| D-49 | Row-level security (was Q-14, decided 16 December 2026): the server signs in as `kb_app`, a role that is not a superuser and cannot bypass the policies. Each transaction starts by setting `app.user_id` (`user_session()`, from the verified token, local to the transaction), and every policy compares with `app_user_id()`, which is empty when nothing is set, so nothing matches. Every table has a policy, including `profiles` and `ingestion_jobs`; `messages`, `message_mentions` and `ingestion_jobs` are checked through their parent. The owner role runs migrations and is subject to the policies too (`FORCE`). Rows that name a book carry the owner as well, and the pair is a foreign key, so text cannot be attached to another person's book even under one's own id | Supabase's `auth.uid()` is empty over a direct connection, and a privileged role skips policies. Tested as the real role, with a deliberately leaky policy to prove the tests fail. **Limit:** the role can set `app.user_id` itself, so this protects against a missing filter or a bug, not against SQL injection; queries stay parameterised |
| D-51 | Sign-in (was Q-15, decided 16 December 2026): Supabase Auth. The web app keeps the session in the browser through Supabase's own client (`@supabase/auth-js`), so the app can send it as a Bearer token, and uses the PKCE flow, so no token ever sits in a page address (only a short-lived code, for Google). The API accepts a token only if it is signed with an ES256 or RS256 key from the project's key list (`/auth/v1/.well-known/jwks.json`), names this project as issuer, has the audience `authenticated`, belongs to a signed-in person (not a service or an anonymous visitor) and has an email. The token's own algorithm and key name never choose the check. The person's id comes from the token only | HTTP-only cookies cannot be read by page script, so the contract's Bearer header needs the token in the browser. **Open:** the strict content security policy from the recommendation is not built yet. It needs the final web and API addresses, and Next.js needs nonces for it, so it belongs to BE-10. Until then a script injected into the page could read the session, which is why Markdown stays sanitised and no raw HTML is rendered |
| D-52 | Request limits: 60 requests a minute per person, 600 a minute per network address before sign-in is checked (many people can share one address); one-minute windows counted in Valkey; the health check is never counted; past the limit the answer is 429 `rate_limited` with `Retry-After`. If Valkey cannot be reached, requests are let through and a warning is logged. Chat's 10 messages a minute comes with BE-8 | Matches the contract. A broken counter must not lock everyone out, and sign-in is still checked on every request. Behind a proxy the address seen is the proxy's until BE-10 decides which forwarded addresses to trust |
| D-53 | Files and limits (BE-4): the browser sends files straight to a private bucket on an S3-compatible service (Cloudflare R2 in production), with a signed link made by the API. The link fixes the file's type and size, expires after 10 minutes (view and download links after 5), and the browser can only write to a staging key (`staging/<person>/<book>`) the API makes, never one from the file name. When the person says the upload finished, the API checks the staged file and copies it, only if it is still the file that was checked, to its final key (`<person>/<book>/original`), which no link can write to; the staging copy is then removed. Limits: 50 MB a file, 1 GB a person, adjustable in settings. A person's space is reserved when the upload link is made, in one statement that also checks the limit, and given back when the book or its shelf is deleted. When the person says the upload finished, the API checks that the stored file has the declared size and that its first bytes fit its type (PDF header, zip header for Word, Excel and PowerPoint, valid text with no zero bytes for TXT and Markdown); otherwise the book is marked failed with a plain-language reason. Deleting removes the files first, then the rows | The file never passes through the API, so a 50 MB upload costs it nothing. Reserving up front stops two uploads started together from both fitting under the limit. Files first means a failure of the file service leaves the book in place and trying again finishes the job, instead of leaving files nobody points to |
| D-54 | Local file storage for development and tests (BE-4, chosen under D-47): `docker compose` runs SeaweedFS (Apache-2.0) as a stand-in for R2, with one throwaway key for this machine. The automated tests keep files in memory and test the real S3 calls with botocore's stubber, so they need nothing running but the database and Valkey. Rejected: MinIO (AGPL), moto (it needs `certifi`, MPL-2.0, which would have needed your approval) | Keeps the licence rule and the tests quick |
| D-55 | Reading books before they are embedded (BE-5): a passage may be saved with no vector, and `embedding` and `embedding_model` must be both empty or both set (migration 0002, a database check). BE-6 fills them in; until then search ignores passages without a vector. Going back (downgrade) deletes the passages that have none | BE-5 must store text before BE-6 can embed it; a pair check stops a vector from being saved without the model that made it |
| D-56 | Ingestion (BE-5, approved 17 December 2026): a separate worker (RQ on Valkey, D-47) reads each book in a fresh child process, with a time limit, three tries for problems outside the book and none for a book that cannot be read. PDFs are read with `pypdfium2` (D-46). Word, Excel, PowerPoint, text and Markdown are turned into a PDF by LibreOffice (MPL-2.0, accepted by the owner for the worker image only: a separate, unmodified program, never linked into our code), so every format has pages, page numbers and one viewer. A scan (almost no text on any page) is marked as unreadable with a friendly reason, and the original is kept; OCR is left for later (Q-09 decided: mark scans unreadable for now) | One path for six formats; failures never lose the original |
| D-57 | Embeddings (BE-6, approved 17 December 2026 with the fake provider only): the worker gives every passage a 768-number vector after saving it, a batch at a time, saving each batch before the next, so a failure keeps what is done and a retry skips it. A book becomes `ready` only when all its passages have vectors. A busy model (limit, overload, dropped connection) is waited for with growing pauses (up to 4 times by default, then the job is retried by the queue, and on the last try the book fails with a plain reason and keeps its passages); a refusal fails the book at once. `KB_EMBEDDING_PROVIDER` has no default: `fake` (a stand-in with no meanings, development and tests only) or `gemini` (needs a key). The Gemini client uses Google's plain REST `embedContent`, one text per request, with the task written into the text (`title: … | text: …`), and no new package. Every passage records its model; `python -m kb_api.ingestion.reembed` queues books whose vectors come from another model, and old vectors stay until the new ones are saved | The tested part is everything except Google itself; P-10 (the model) and P-13 (who may send real files) stay open |
| D-58 | Retrieval and answers (BE-7, approved 17 December 2026 with fake models only; settles P-11, Q-13 and Q-18 as recommended): a question is searched two ways inside the person's own session, by meaning (main signal, weight 1) and by any of its words (second signal, weight 0.5), the two lists are fused by weighted reciprocal rank, and up to ten passages go to the model. Only ready books and only passages embedded by the model in use are searched, and the result is checked against the scope again. A mention limits the search to those books, else a shelf, else the library. A follow-up is rewritten to stand alone before searching and falls back to its own words if that fails. The answer streams as plain text with `[n]` markers; at the end the markers are checked: made-up numbers are removed, and an answer that names no real passage is replaced by the plain sentence "I could not find that in your books.". With nothing found the model is not asked. Evaluation pass mark 85% (Q-18). Settings `KB_ANSWER_PROVIDER` (no default) and `KB_ANSWER_MODEL` | Grounded or nothing; Q-13's streaming rule needs the final check |
| D-59 | Chat (BE-8, approved 18 December 2026 with fake models only; carries out the BE-7 notes a to c): a question uses **three short database transactions and none while the model writes**: (1) check and save the question (the chat is yours, the mentioned books and shelf exist and are yours, today's limit, the question and its mentions, the chat's title from the first question), (2) read the books, (3) save the answer. Unknown or foreign books are refused with 404 `document_not_found` (never dropped). Everything that can be refused is an ordinary JSON error before the stream starts; after `start` a failure is an `error` event. Order of events: `start`, `token`s, `citation`s, then `done` (or `error`). The answer is saved however it ends: finished, stopped, failed or the person left (the save is shielded from the cancellation); anything but a finished answer is `incomplete`. Stop: an in-process list of running answers (owner and chat must match); it works even before the first word. **Known limit: stop only reaches the process that is writing the answer, so behind several server processes it needs Valkey.** Write again: only the last answer, and only if it is an answer (else 409 `message_not_regenerable`); the old answer is deleted when the new one starts; the question's mentions are kept, its shelf is not (not stored). The daily limit counts questions asked and answers written again (`usage_events`, kind `chat`, per UTC day, default 100, `KB_DAILY_QUESTION_LIMIT`; the person's profile row is locked while counting, so two questions at once cannot both pass). Token counts are estimates (4 characters a token): the REST stream does not report them. The app's database role ends a transaction left idle for 60 seconds (migration 0003). The model is shown the six latest earlier questions of the chat, each cut to 1,000 characters | A slow model must not use up connections; a person who leaves must not lose the answer; the limit must not be beatable by speed |
| D-60 | Annotations and account (BE-9, approved 18 December 2026; account deletion with an optional Supabase admin key, as recommended): highlights (rectangles as fractions of the page, five colours, a note that null removes), bookmarks (one per page, a second is 409 `bookmark_exists`), notes (for a book or the whole library, plain text) and reading state (defaults for a book never opened; saved with an upsert). A page past the end of a book whose length is known is refused with 422. Every one is the person's own through row-level security and a composite key that ties it to a book of the same person, so another person's book or annotation is 404. `GET /me` gives the profile, storage and today's questions; `PATCH /me` the name (1 to 80 characters); `GET /me/export` everything (shelves, books, highlights, bookmarks, notes, chats with messages) read in pages of 100. `DELETE /me` needs the word DELETE: it deletes the files first (as for any book, so a storage failure changes nothing and trying again finishes), then the profile, which takes every row with it, then, **only if `KB_SUPABASE_SERVICE_ROLE_KEY` is set**, the person's Supabase login through its admin API (no redirects, 10 seconds, a missing user counts as done). If the login cannot be closed the data is already gone and the answer is 503 `account_deletion_incomplete`; trying again finishes. Without the key the login stays and the person could sign in again to an empty library | The key can do anything to the project's users, so it is optional and read in one place; data deletion must never depend on it |
| D-61 | BE-10 (approved 19 December 2026 "with your recommendations"): done now, with no account or paid service: the operating pack in `docs/` (runbook, go-live checklist, OWASP checklist, user guide, privacy policy and terms **drafts**), backup, restore and restore-drill scripts in `scripts/`, and a switch for the interactive API pages (`KB_API_DOCS`, off in production). Everything that needs an account, a host or a decision is proposed (P-17 to P-20) and waits for the owner: staging and production, the real-API run of the web app and the Playwright suite on staging, Sentry, the load test, the deploy pipeline, the beta and the launch. D-19 still holds: no deployment of any kind without separate approval | The owner approved BE-10 without naming hosts or services; nothing was created, paid for or deployed on their behalf |
| D-62 | Owner decisions, 19 December 2026: hosting was **Vercel** (web) and **Render** (API, worker, Valkey), later replaced by Vercel plus the owner's own computer (D-65) with Supabase, Cloudflare R2 and Gemini (settles P-17); Sentry (P-18), Locust (P-19) and a GitHub Actions deploy pipeline (P-20) are accepted as recommended and are built once the accounts exist (Sentry needs its key, Locust needs staging, the pipeline needs the Render and Vercel projects). `Prompt.txt` and all `.docx` files stay git-ignored. Where each account's values go: `docs/accounts-setup.md`. D-19 still holds: nothing is deployed until the owner says so | The owner chose the hosts and accepted the recommendations for the rest |
| D-63 | Speed of a signed-in request (BE-10, owner-approved 19 December 2026): measured on a hosted database, a request cost about eight database round trips and the first connection over a second. Now: the profile and deleted-account check is one statement (still refuses and writes nothing for an hour after a deletion); a pooled connection is tested only after 30 seconds idle (was: every checkout); one connection is opened at start. Five trips remain (begin, who, profile check, the request's own query, commit), pinned by `tests/db/test_round_trips.py`. Not done on purpose: remembering a profile in memory (it would weaken the one-hour refusal across several server processes) | Cuts about a third of the time of every request without changing what is checked |
| D-64 | Error tracking (BE-10, P-18 accepted 19 December 2026): the API and the worker use `sentry-sdk` (MIT), switched on only when `KB_SENTRY_DSN` is set, errors only (no traces). It sends where an error happened and nothing about the person: request bodies, headers, cookies, query text, user, database values and local variables are never collected, and emails, sign-in tokens and keys inside messages are replaced before sending. A test with a capturing transport proves a crash during a request reports nothing the person sent. Verified on 20 December 2026 with the owner's Sentry project (EU region): a deliberate API error and a deliberate worker job failure both arrived. Not yet checked by hand: the privacy view of an event in the Sentry screen. The web app's Sentry (`@sentry/nextjs`) is still to do | Without it nobody is told when production breaks; with the limits above it does not become a second copy of people's data | Done in code; needs the owner's DSN |
| D-65 | Hosting, free plans only (BE-10, owner decision 20 December 2026: "no paid plans anywhere"; replaces the Render choice of D-62, approved as Option A): the **web app** is on Vercel Hobby (`apps/web/vercel.json` turns Git-triggered deployments off). The **API, the worker and the queue store (Valkey)** run on the owner's computer with `compose.beta.yaml` (project `knowledge-bank-beta`: read-only containers, all capabilities dropped, API bound to 127.0.0.1, interactive pages off, worker limited to 2 GB and 2 CPUs) and reach the internet through a free tunnel; Supabase, R2, Gemini and Sentry stay on free tiers. Steps and the address-change checklist: `docs/beta-hosting.md`. Checked locally on 20 December 2026: the stack starts healthy with real models and Sentry; through a Cloudflare quick tunnel the health check answers, a missing sign-in is refused, CORS allows only the listed origin, `/docs` is off, and the rate limiter sees the real client address (`FORWARDED_ALLOW_IPS`). Costs of the choice: the computer must stay on; a quick tunnel address changes every run and `NEXT_PUBLIC_API_BASE_URL` is baked into the Vercel build, so a stable address (Tailscale Funnel or ngrok's one free address) is recommended but **not tested**; Supabase pauses free projects after about a week idle. Open and unresolved: a Gemini key that is free keeps real people's files out (P-13/Q-04), because a paid key is excluded. Dropped: `render.yaml` and the `KB_IMAGE` Dockerfile switch (never committed). Not verified: Vercel's first import, Tailscale Funnel and ngrok limits | Free-only rule; nothing was created, paid for or deployed. D-19 still holds | Before the beta |
| D-66 | Web security headers and hosted-build checks (final audit Phase A, owner-approved 20 December 2026): every page of the web app now sends a Content-Security-Policy, `X-Frame-Options: DENY`, `nosniff`, a referrer policy, a permissions policy and HSTS (`apps/web/src/lib/security/headers.ts`, set in `next.config.ts`). The policy lets the browser talk only to the page itself, the API address, the Supabase address and `https://*.r2.cloudflarestorage.com` (file links); it forbids framing, plug-ins and a changed base address. **Known compromise:** scripts keep `'unsafe-inline'`, because Next.js writes inline scripts into each page and a per-request nonce would make every page render on demand; that weakens the policy against injected scripts, so the app's other defences (no raw HTML from documents or models) still matter. A file store on a custom address (not `r2.cloudflarestorage.com`) needs that address added to the list. A Vercel build now stops with a plain message if `NEXT_PUBLIC_API_MODE` is missing (the app would silently show sample data) or, in real mode, if the API address is not https or a Supabase setting is missing. GitHub Actions are pinned to commit hashes (the tag is kept as a comment). **Not done:** a `uv` dependency cool-down (`exclude-newer`), because the locked `boto3>=1.45.2` was published within the last week and the lock could not be resolved. Tests: 12 unit tests, and an end-to-end test in three browsers that checks the headers and that the library, the reader and the assistant raise no policy violation (mock mode). **Not verified:** the policy against the real API, Supabase and R2 in a browser; check upload, the reader and sign-in on the first real deployment | Without a policy one injected script could read the saved session; a hosted build that is wrong should fail, not guess | Before the beta |
| D-67 | Reliability (final audit Phase B, owner-approved 20 December 2026): (1) **Scheduled, locked database backup** for the free Supabase plan, which has none of its own: `scripts/backup-scheduled.ps1` (Windows, run by Task Scheduler) takes the dump in a throw-away Docker container, locks it with `kb_api.ops.backup_vault` (AES-256-GCM, key from the passphrase with scrypt; a changed byte or a wrong passphrase fails to open; the plain dump is deleted at once and only after the locked copy opens), keeps 14 days and never fewer than the newest 3. Settings come from a file outside the repository (`docs/backup-settings.example`). It uses `cryptography`, already installed through `pyjwt[crypto]`; no new package. Proven on the local stack on 20 December 2026: a backup was made, opened, restored with `scripts/restore-db.sh` into a scratch database and the row counts matched (profiles, documents, chunks, messages, shelves; the local database holds no chunks, so passages were not exercised); a wrong passphrase, a folder inside the repository and a wrong database password all exit 1 and leave no plain file; 14 unit tests. **Not verified:** a run against the real Supabase project (needs the owner's login with row-security bypass, DESIGN.md runbook section 4), the Task Scheduler registration, and the PostgreSQL 17 image against Supabase's server version. **Not covered:** the file bucket, and Supabase's `auth` data. The backup is only as safe as the passphrase and the folder: a lost passphrase cannot be recovered. (2) **Steadier tests under load:** the Playwright suite runs two workers at a time (it timed out at random with three browsers plus the Docker stack), and Vitest's test limit is 15 s (a chat test took 4.7 s of the 5 s default); no test was skipped or weakened | The free plan has no backups; the audit saw 5 end-to-end timeouts and one unit failure that passed when repeated | Before the beta |
| D-68 | Retrieval and answer quality on real books (final audit Phase C, owner-approved 20 December 2026; the numbers below were measured at the word weight of 0.5; **the owner then chose 0.2 and `WORD_WEIGHT` is now 0.2 (retrieval.py); the real-model rerun at 0.2 is still to do: the free tier's embedding limit answered 429 for over an hour after four runs, so it was not possible on 20 December**): `tests/rag/test_real_models.py` (marker `real_models`, off by default, needs the Gemini key and the three public-domain PDFs of `spikes/be-0/README.md`) runs the real ingestion, `gemini-embedding-2` (768 dimensions) and `gemini-3.5-flash-lite` on NIST SP 800-63B (110 passages), IRS Publication 501 (86) and a 1953 NACA scan with a noisy text layer (29): 19 questions, 15 answerable (each right page is found from a phrase in the text the pipeline reads), 4 not in the books. **Results, two runs:** score 89.5% then 78.9% (pass mark 85%, Q-18); refusals of the 4 unanswerable questions 100% both times; no answer cited another book; the right page was among the 10 passages sent for 14 of 15 questions (both runs, same passages). The two runs differed because the answer step is not steady: with the right passage present the model sometimes refused or cited another page (password length, the worksheet question), so **the pass mark cannot be said to be met or missed with 15 questions** (one question is 6.7 points). **Finding:** word search does not help on this corpus. With the right page among the first 10 passages for 15 of 15 questions when meaning search leads, and 9 of 15 when only word search does, the fused list found 14 of 15 at word weight 0.5 (today's setting) and 15 of 15 at 0.0 to 0.2; the mean rank of the right page was 1.6 at weight 0, 2.2 at 0.1, 3.4 at 0.5 and 4.0 at 1.0, and fewer passages sent made weight 0.5 worse (13 of 15 with 5 passages). Word search with OR-matched question words puts common-word pages ahead. **Limits of this evidence:** 15 questions, 3 English government documents, questions written by one person after reading the text, and the weight was swept on the same questions it is judged on. Not measured: exact names, codes and numbers (where word search should help), other languages, long books, and answer quality beyond the citation check. **Decision (owner, 20 December 2026): lower the word weight to 0.2. Still open: a reranker.** A reranker was not tried. A third run to find why the model refuses when the passage is present was stopped when the free tier's rate limit held it for over half an hour | Measured on the real pipeline, not the made-up library the normal tests use | Before real users |
| D-69 | Owner decisions, 20 December 2026: (1) **No reranker in version 1** (recommended): the right page is already in the top 10 for 15 of 15 sample questions at word weight 0.2 (D-68), a reranker adds a model call, delay, quota use and a dependency, and the free tier is tight; revisit only if real use shows wrong passages ranked low. (2) **The free Gemini key stays**, because the app is for the owner's personal use; Google may use the text sent, and the owner accepts that. This settles P-13 and Q-04 for one person only: inviting others needs a new decision, and NFR-004 (files never train models) is not met on the free tier. (3) **MIT licence** (`LICENSE`). (4) The Cloudflare tunnel stays: the web app on Vercel needs a public address for the API on the owner's PC (D-65); with no tunnel the web app would also have to run on that PC | Keeps the project free and simple; each point is reversible |
| D-70 | **AI usage page** (owner-approved 20 December 2026: counted percentage, every signed-in person, fail-fast fix, one phase). Findings: Google gives **no** remaining-quota figure for an API key (no header, no endpoint); the only real data is what the app counts and what a 429 answer says (limit window and size in `QuotaFailure.quotaId` and `quotaValue`, wait in `RetryInfo`, checked against a real answer). So: the clients count requests Google accepted and record each reported limit in Valkey (`kb:usage:<model>:*`, best effort, shared by API and worker); `GET /api/v1/model-status` (contract 1.0.0 → **1.1.0**, additive, approved here as D-43 requires) returns status, the count, the daily size **as last reported**, a percentage **only when that size is known** (the app's own count against it; zero when Google says the day is used up) and the reset (Google's reported time, else its published midnight Pacific). The web page `/ai-usage` shows a ring (green above 65%, orange 45% to 65% inclusive, red below 45%, neutral when unknown; the number and a word are always written; a pulse below 10% unless reduced motion), a countdown that ticks once a minute (each second only in the last minute, paused in a hidden tab) and a **Go back** button that stays in the app (library when nothing came before). **Fail fast:** a used-up *daily* limit ends the embedding retries at once, a book ends `failed` with a plain reason and keeps its passages (Try again continues), and chat says `ai_limit_reached`. New: `caution` colour tokens, no new dependency (`tzdata` was already installed through `botocore`). Limits: Google counts per project, not per key, and the app does not see requests made elsewhere; the app's count resets by Pacific date and is lost if Valkey is flushed | Makes a used-up allowance understandable instead of "taking a break", without inventing numbers |
| D-71 | **Vercel deploys `main` automatically** (owner decision, 21 December 2026; changes D-19 and D-65 for the web app only). `apps/web/vercel.json` allows Git-triggered deployments for `main` and no other branch (Vercel deploys a branch when at least one matching rule is true). A merge into `main` therefore publishes the web app, without waiting for the GitHub checks. The API, the worker and every other deployment still need the owner's say |
| D-50 | Scale and search settings (was Q-16, decided 16 December 2026): design for about 100 people with up to 20,000 chunks each (2 million vectors). One person's search keeps the `user_id` index, so PostgreSQL may search that person's rows exactly. When it uses the vector index instead, set `hnsw.ef_search = 100` and `hnsw.iterative_scan = relaxed_order` for the search transaction | Measured (`apps/api/tools/filtered_recall.py`, 100 people with 1,000 chunks each): with the vector index alone and PostgreSQL's default settings, a person with 1% of the rows got only 68.7% of the right passages; `ef_search = 100`, or 100 with iterative scan, gave 100%; iterative scan alone gave 92.9%. With the `user_id` index available, every setting gave 100% in about 6 ms. **Not tested:** 2 million vectors, and real documents (the test text was made up, and each person's topics were distinct, which flatters the vector index). BE-7 repeats the check on real books |

## 14. Proposals awaiting approval

| ID | Proposal | Why | Needed by |
| --- | --- | --- | --- |
| P-10 | Embeddings with `gemini-embedding-2` at 768 dimensions; answers with `gemini-3.5-flash-lite`, tested again on a paid key. **BE-6 built the client but has not run it against Google (D-57)** | Works in the spike; the larger models were too slow or capped at 20 requests a day on the free tier (Q-10) | BE-6 (BE-1 uses no model) |
| P-11 | **Decided 17 December 2026 (D-58).** Meaning search is the main search; word search is a second signal; send up to ten passages | Strict check: meaning 10 of 10 at ten passages, word search 5 of 10 | BE-7 |
| P-13 | **Decided 20 December 2026 (D-69): the free key stays, personal use.** Was: real users' files go to a paid Gemini key only; decide who the app is for | The free tier lets Google use and read content; apps for under-18s and unpaid use in Europe are barred (Q-04) | Before real users |

| P-15 | How confirmation emails reach people. D-30 uses a 6-number code typed by the person. Supabase's own documentation says projects created after 3 June 2026 cannot edit email templates while they use the built-in email service, and that service is limited to 2 emails an hour. So real sign-ups need a custom email sender (SMTP, from a provider with a free tier) before the code can appear in the email, or the screens must change to a link | Read from Supabase's pages through a summarising tool, not tried on a real project. Check on the real project first | Before real users |
| P-16 | **Answer caching** (PLAN.md BE-8 lists "caching"; nothing was built). Answers differ for every person's books and "write again" must give a new answer, so caching whole answers is unsafe. A cache of question embeddings (the only costly repeated step) is possible with Valkey. Decide if it is wanted before real traffic | Cost and speed only; not needed for correctness | Before real users |
| P-17 | **Hosting.** Recommended: the web app on Vercel (D-02; its free plan is for non-commercial use, fine for a personal project); the API and the worker as two containers on one container host with a small plan (for example Fly.io, Render or Railway: the images already exist in `apps/api/Dockerfile`); the database and sign-in on Supabase; files on Cloudflare R2; Valkey managed (any Redis-compatible service) or one more container. Prices and free-tier terms must be checked at the time; none was checked here | Keeps the stack the specifications already chose, with one place for each job; nothing is locked to a host because everything runs from the images and `KB_` settings | Before staging |
| P-18 | **Error tracking with Sentry** (`sentry-sdk` for the API and the worker, `@sentry/nextjs` for the web app; both MIT, free developer plan). It would be set up to send no personal data (`send_default_pii` off, request bodies and answers scrubbed). Needs the owner's Sentry account and a decision, because it sends data to a third company | Without it nobody is told when production breaks | Before real users |
| P-19 | **Load test with Locust** (MIT), run from the owner's computer against staging, never against production, with the fake models first (our own limits) and then a small real run to measure NFR-001. k6 is AGPL and is not proposed. A new development dependency | Our own code can be tested without Google; the real model's speed only on staging | Before real users |
| P-20 | **Deploy pipeline**: a GitHub Actions workflow that builds the images, runs the migrations as the owner, deploys the worker and the API, and checks `/api/v1/health`, started by hand or on a merge to `main` with an approval step. Written once P-17 is decided; D-19 forbids any deployment before that | One repeatable way to ship and roll back (runbook section 3) | After P-17 |

## 15. Open questions

### Before or during the frontend

| ID | Question | Recommendation | Needed by |
| --- | --- | --- | --- |

### Before the backend

| ID | Question | Recommendation |
| --- | --- | --- |
| Q-04 | **Settled for personal use by D-69.** NFR-004 says files never train models, but Gemini's unpaid tier may use submitted content to improve products | Check current terms; likely paid tier for real user data. Conflicts with zero budget |
| Q-09 | Scanned PDFs need a text layer for highlighting | **Decided 17 December 2026 (D-56):** for now a scan is marked unreadable with a friendly reason and the original is kept. OCR to produce a searchable PDF is a later phase, if the owner wants it |
| Q-10 | `Prompt.txt` names Gemini 1.5/2.5 and text-embedding-004, which are retired or at risk | Choose current models in BE-0; confirm 768 dimensions |
| Q-13 | Answers must be schema-validated JSON and also stream as text; partial JSON is not displayable | **Decided 17 December 2026 (D-58):** stream text with source markers; validate citations at the end |
| Q-17 | ARQ/RQ, Redis and the local S3 emulator (MinIO) need license and maintenance checks; PostgreSQL 16 needs an availability check | Verify in BE-0 |
| Q-18 | Evaluation threshold: 100% in `Prompt.txt`, 85% in the SRS | **Decided 17 December 2026 (D-58):** use 85% |
