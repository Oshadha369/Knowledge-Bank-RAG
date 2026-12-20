# API reference

Generated from [`contracts/openapi.yaml`](../../contracts/openapi.yaml) **version 1.1.0**, which is the source of truth: if this page and the contract differ, the contract wins. The contract is frozen at 1.0.0; a change needs the owner's approval and a new version number, with the generated types, the mock and the tests changed together (CLAUDE.md section 5).

## Conventions

- Base path `/api/v1`. JSON uses `snake_case`; ids are UUIDs; times are ISO-8601 UTC; lists use cursor pagination (`limit`, `cursor`; the answer has `items` and `next_cursor`).
- **Authentication:** every endpoint except `GET /health` needs `Authorization: Bearer <access token>`, the token Supabase gives the signed-in person. The API verifies it (ES256 or RS256 against the project's published keys, issuer and audience checked); it never signs anyone in. Sign-up, sign-in and password reset are Supabase's, called by the web app directly.
- **Ownership:** a resource that belongs to someone else is reported as `404`, never `403`.
- **Errors:** one body for every failure, always with a `request_id` (also the `X-Request-ID` header):

  ```json
  {"error": {"code": "shelf_not_found", "message": "Friendly text safe to show.", "request_id": "...", "details": {}}}
  ```
- Every endpoint can also answer `401` (`token_missing`, `token_expired`, `token_invalid`), `429` (`rate_limited`, with `Retry-After`) and `5xx` (`internal_error`, `provider_unavailable`, `storage_unavailable`).
- **Streaming:** `POST /chats/{chat_id}/messages` and the regenerate call answer with Server-Sent Events (`text/event-stream`): `start`, then any number of `token` and `citation`, then `done` (or `error`).

## Account

| Method and path | What it does | Request | Success | Other answers |
| --- | --- | --- | --- | --- |
| `GET /health` | Public health check **(public)** | none | 200 object |  |
| `GET /me` | Current profile and usage | none | 200 `Profile` | 401 |
| `PATCH /me` | Update the display name | body: `ProfileUpdate` | 200 `Profile` | 401, 422 |
| `DELETE /me` | Delete the account and all data | body: `AccountDelete` | 204 none | 401, 422 |
| `GET /model-status` | How much of the AI models' allowance the app has used | none | 200 `ModelStatusReport` | 401 |
| `GET /me/export` | Download all of the user's data (NFR-004) | none | 200 `DataExport` | 401 |

## Shelves

| Method and path | What it does | Request | Success | Other answers |
| --- | --- | --- | --- | --- |
| `GET /shelves` | List shelves with document counts | `limit` (query), `cursor` (query) | 200 `ShelfPage` | 401, 422 |
| `POST /shelves` | Create a shelf | body: `ShelfCreate` | 201 `Shelf` | 401, 409, 422 |
| `PATCH /shelves/{shelf_id}` | Rename, recolor, change icon or position | `shelf_id` (path)<br>body: `ShelfUpdate` | 200 `Shelf` | 401, 404, 409, 422 |
| `DELETE /shelves/{shelf_id}` | Delete a shelf and every document on it | `shelf_id` (path) | 204 none | 401, 404 |

## Documents

| Method and path | What it does | Request | Success | Other answers |
| --- | --- | --- | --- | --- |
| `GET /shelves/{shelf_id}/documents` | List the documents on a shelf, newest first | `shelf_id` (path), `limit` (query), `cursor` (query), `q` (query) | 200 `DocumentPage` | 401, 422, 404 |
| `GET /search` | Find documents across the library by name | `limit` (query), `cursor` (query), `q` (query), `shelf_id` (query), `status` (query) | 200 `DocumentPage` | 401, 422 |
| `POST /documents/upload-url` | Create a document record and get a pre-signed upload URL | body: `UploadRequest` | 201 `UploadTicket` | 401, 403, 404, 422 |
| `GET /documents/{id}` | Document details and processing status | `id` (path) | 200 `Document` | 401, 404 |
| `PATCH /documents/{id}` | Rename a document or move it to another shelf | `id` (path)<br>body: `DocumentUpdate` | 200 `Document` | 401, 404, 422 |
| `DELETE /documents/{id}` | Delete a document, its file, search data and annotations | `id` (path) | 204 none | 401, 404 |
| `POST /documents/{id}/complete` | Tell the API the file upload finished; starts processing | `id` (path) | 202 `DocumentStatusResult` | 401, 404, 409 |
| `POST /documents/{id}/retry` | Retry processing of a failed document | `id` (path) | 202 `DocumentStatusResult` | 401, 404, 409 |
| `GET /documents/{id}/view-url` | Short-lived URL of the PDF the viewer shows | `id` (path) | 200 `SignedUrl` | 401, 404, 409 |
| `GET /documents/{id}/download-url` | Short-lived URL of the original file | `id` (path) | 200 `SignedUrl` | 401, 404, 409 |

## Annotations

| Method and path | What it does | Request | Success | Other answers |
| --- | --- | --- | --- | --- |
| `GET /documents/{id}/highlights` | List the highlights of a document | `id` (path), `limit` (query), `cursor` (query) | 200 `HighlightPage` | 401, 422, 404 |
| `POST /documents/{id}/highlights` | Create a highlight | `id` (path)<br>body: `HighlightCreate` | 201 `Highlight` | 401, 404, 422 |
| `PATCH /highlights/{id}` | Change the color or note of a highlight | `id` (path)<br>body: `HighlightUpdate` | 200 `Highlight` | 401, 404, 422 |
| `DELETE /highlights/{id}` | Delete a highlight | `id` (path) | 204 none | 401, 404 |
| `GET /documents/{id}/bookmarks` | List the bookmarks of a document | `id` (path), `limit` (query), `cursor` (query) | 200 `BookmarkPage` | 401, 422, 404 |
| `POST /documents/{id}/bookmarks` | Bookmark a page | `id` (path)<br>body: `BookmarkCreate` | 201 `Bookmark` | 401, 404, 409, 422 |
| `DELETE /bookmarks/{id}` | Delete a bookmark | `id` (path) | 204 none | 401, 404 |
| `GET /notes` | List short notes | `limit` (query), `cursor` (query), `document_id` (query) | 200 `NotePage` | 401, 422 |
| `POST /notes` | Create a note, for a document or for the whole library | body: `NoteCreate` | 201 `Note` | 401, 404, 422 |
| `PATCH /notes/{id}` | Edit a note | `id` (path)<br>body: `NoteUpdate` | 200 `Note` | 401, 404, 422 |
| `DELETE /notes/{id}` | Delete a note | `id` (path) | 204 none | 401, 404 |
| `GET /documents/{id}/reading-state` | Last page and zoom of a document | `id` (path) | 200 `ReadingState` | 401, 404 |
| `PUT /documents/{id}/reading-state` | Save the last page and zoom of a document | `id` (path)<br>body: `ReadingStateInput` | 200 `ReadingState` | 401, 404, 422 |

## Chat

| Method and path | What it does | Request | Success | Other answers |
| --- | --- | --- | --- | --- |
| `GET /chats` | List chats, most recently active first | `limit` (query), `cursor` (query) | 200 `ChatPage` | 401, 422 |
| `POST /chats` | Create a chat | body: `ChatCreate` | 201 `Chat` | 401, 422 |
| `PATCH /chats/{chat_id}` | Rename a chat | `chat_id` (path)<br>body: `ChatUpdate` | 200 `Chat` | 401, 404, 422 |
| `DELETE /chats/{chat_id}` | Delete a chat and its messages | `chat_id` (path) | 204 none | 401, 404 |
| `GET /chats/{chat_id}/messages` | Message history, oldest first | `chat_id` (path), `limit` (query), `cursor` (query) | 200 `MessagePage` | 401, 422, 404 |
| `POST /chats/{chat_id}/messages` | Ask a question; the answer streams back | `chat_id` (path)<br>body: `MessageCreate` | 200 `event stream` | 401, 403, 404, 422, 429 |
| `POST /chats/{chat_id}/messages/{message_id}/stop` | Stop an answer that is being generated | `chat_id` (path), `message_id` (path) | 204 none | 401, 404 |
| `POST /chats/{chat_id}/messages/{message_id}/regenerate` | Replace the last answer with a new one; the answer streams back | `chat_id` (path), `message_id` (path) | 200 `event stream` | 401, 403, 404, 409, 429 |

## Schemas

Fields marked * are required.

### ErrorResponse

| Field | Type | Notes |
| --- | --- | --- |
| `error`* | object |  |

### Profile

| Field | Type | Notes |
| --- | --- | --- |
| `id`* | string (uuid) |  |
| `email`* | string (email) |  |
| `display_name`* | string or null |  |
| `storage_used_bytes`* | integer |  |
| `storage_limit_bytes`* | integer |  |
| `max_file_size_bytes`* | integer |  |
| `questions_today`* | integer |  |
| `questions_daily_limit`* | integer |  |
| `created_at`* | string (date-time) |  |

### ModelStatusReport

| Field | Type | Notes |
| --- | --- | --- |
| `generated_at`* | string (date-time) |  |
| `models`* | array of ModelStatus |  |

### ModelStatus

| Field | Type | Notes |
| --- | --- | --- |
| `model`* | string |  |
| `purpose`* | `embeddings` \| `answers` |  |
| `provider`* | `gemini` \| `fake` | `fake` is a built-in practice model with no usage to show. |
| `status`* | `available` \| `busy` \| `daily_limit_reached` \| `unknown` | `busy`: the provider asked us to slow down for a short while. `daily_limit_reached`: the day's allowance is used up. `unknown`: nothing recorded yet, or not readable. |
| `requests_today`* | integer or null |  |
| `daily_limit`* | integer or null |  |
| `remaining`* | integer or null |  |
| `remaining_percent`* | number or null |  |
| `percent_basis`* | `counted_by_app` \| `None` |  |
| `resets_at`* | string or null (date-time) |  |
| `reset_source`* | `reported_by_provider` \| `documented_schedule` \| `None` |  |
| `reset_zone`* | string or null | The provider's time zone for a documented schedule, like America/Los_Angeles. |
| `last_success_at`* | string or null (date-time) |  |
| `message`* | string | Plain-language text safe to show. |

### ProfileUpdate

| Field | Type | Notes |
| --- | --- | --- |
| `display_name`* | string |  |

### AccountDelete

| Field | Type | Notes |
| --- | --- | --- |
| `confirmation`* | `DELETE` | The user must type the word DELETE. |

### DataExport

| Field | Type | Notes |
| --- | --- | --- |
| `exported_at`* | string (date-time) |  |
| `profile`* | Profile |  |
| `shelves`* | array of Shelf |  |
| `documents`* | array of Document |  |
| `highlights`* | array of Highlight |  |
| `bookmarks`* | array of Bookmark |  |
| `notes`* | array of Note |  |
| `chats`* | array of object |  |

### ShelfColor

Palette key. The app maps it to an accessible color.

One of: `red`, `orange`, `yellow`, `green`, `teal`, `blue`, `purple`, `pink`

### ShelfIcon

Icon key. The app maps it to a Lucide icon.

One of: `book`, `library`, `graduation-cap`, `flask-conical`, `landmark`, `briefcase`, `calculator`, `globe`, `lightbulb`, `heart`, `music`, `palette`

### Shelf

| Field | Type | Notes |
| --- | --- | --- |
| `id`* | string (uuid) |  |
| `name`* | string |  |
| `color`* | ShelfColor |  |
| `icon`* | ShelfIcon |  |
| `position`* | integer | Sidebar order, starting at 0. |
| `document_count`* | integer |  |
| `created_at`* | string (date-time) |  |
| `updated_at`* | string (date-time) |  |

### ShelfCreate

| Field | Type | Notes |
| --- | --- | --- |
| `name`* | string | Unique per user, ignoring case. |
| `color` | ShelfColor |  |
| `icon` | ShelfIcon |  |

### ShelfUpdate

| Field | Type | Notes |
| --- | --- | --- |
| `name` | string |  |
| `color` | ShelfColor |  |
| `icon` | ShelfIcon |  |
| `position` | integer |  |

### ShelfPage

Combines: `PageInfo`, inline fields

### DocumentStatus

One of: `uploading`, `processing`, `ready`, `failed`

### Document

| Field | Type | Notes |
| --- | --- | --- |
| `id`* | string (uuid) |  |
| `shelf_id`* | string (uuid) |  |
| `name`* | string | Display name; can be changed. |
| `original_filename`* | string |  |
| `mime_type`* | string |  |
| `size_bytes`* | integer |  |
| `status`* | DocumentStatus |  |
| `error_message`* | string or null | Friendly reason, set only when `status` is `failed`. |
| `page_count`* | integer or null | Known once the document is ready. |
| `created_at`* | string (date-time) |  |
| `updated_at`* | string (date-time) |  |

### DocumentUpdate

| Field | Type | Notes |
| --- | --- | --- |
| `name` | string |  |
| `shelf_id` | string (uuid) |  |

### DocumentPage

Combines: `PageInfo`, inline fields

### DocumentStatusResult

| Field | Type | Notes |
| --- | --- | --- |
| `id`* | string (uuid) |  |
| `status`* | DocumentStatus |  |

### UploadRequest

| Field | Type | Notes |
| --- | --- | --- |
| `shelf_id`* | string (uuid) |  |
| `filename`* | string |  |
| `mime_type`* | string | PDF, DOCX, XLSX, PPTX, TXT or MD. |
| `size_bytes`* | integer |  |

### UploadTicket

| Field | Type | Notes |
| --- | --- | --- |
| `document`* | Document |  |
| `upload`* | object |  |

### SignedUrl

| Field | Type | Notes |
| --- | --- | --- |
| `url`* | string |  |
| `expires_in`* | integer | Seconds. |

### HighlightColor

One of: `yellow`, `green`, `blue`, `pink`, `orange`

### Rect

A rectangle as a fraction of the page width and height, so it is right at any zoom.

| Field | Type | Notes |
| --- | --- | --- |
| `x`* | number |  |
| `y`* | number |  |
| `w`* | number |  |
| `h`* | number |  |

### Highlight

| Field | Type | Notes |
| --- | --- | --- |
| `id`* | string (uuid) |  |
| `document_id`* | string (uuid) |  |
| `page`* | integer |  |
| `rects`* | array of Rect |  |
| `color`* | HighlightColor |  |
| `text_excerpt`* | string or null |  |
| `note`* | string or null |  |
| `created_at`* | string (date-time) |  |
| `updated_at`* | string (date-time) |  |

### HighlightCreate

| Field | Type | Notes |
| --- | --- | --- |
| `page`* | integer |  |
| `rects`* | array of Rect |  |
| `color`* | HighlightColor |  |
| `text_excerpt` | string |  |
| `note` | string |  |

### HighlightUpdate

| Field | Type | Notes |
| --- | --- | --- |
| `color` | HighlightColor |  |
| `note` | string or null | Null removes the note. |

### HighlightPage

Combines: `PageInfo`, inline fields

### Bookmark

| Field | Type | Notes |
| --- | --- | --- |
| `id`* | string (uuid) |  |
| `document_id`* | string (uuid) |  |
| `page`* | integer |  |
| `label`* | string or null |  |
| `created_at`* | string (date-time) |  |

### BookmarkCreate

| Field | Type | Notes |
| --- | --- | --- |
| `page`* | integer | One bookmark per page; a second one is a conflict. |
| `label` | string |  |

### BookmarkPage

Combines: `PageInfo`, inline fields

### Note

| Field | Type | Notes |
| --- | --- | --- |
| `id`* | string (uuid) |  |
| `document_id`* | string or null (uuid) | Null for a library note. |
| `title`* | string or null |  |
| `content`* | string | Plain text. |
| `created_at`* | string (date-time) |  |
| `updated_at`* | string (date-time) |  |

### NoteCreate

| Field | Type | Notes |
| --- | --- | --- |
| `document_id` | string (uuid) |  |
| `title` | string |  |
| `content`* | string |  |

### NoteUpdate

| Field | Type | Notes |
| --- | --- | --- |
| `title` | string or null |  |
| `content` | string |  |

### NotePage

Combines: `PageInfo`, inline fields

### ZoomMode

One of: `fit_width`, `custom`

### ReadingState

| Field | Type | Notes |
| --- | --- | --- |
| `last_page`* | integer |  |
| `zoom`* | number | 1 means 100%. |
| `zoom_mode`* | ZoomMode |  |
| `updated_at`* | string or null (date-time) |  |

### ReadingStateInput

| Field | Type | Notes |
| --- | --- | --- |
| `last_page`* | integer |  |
| `zoom`* | number |  |
| `zoom_mode`* | ZoomMode |  |

### Chat

| Field | Type | Notes |
| --- | --- | --- |
| `id`* | string (uuid) |  |
| `title`* | string | Taken from the first question until renamed. |
| `created_at`* | string (date-time) |  |
| `updated_at`* | string (date-time) |  |

### ChatCreate

| Field | Type | Notes |
| --- | --- | --- |
| `title` | string |  |

### ChatUpdate

| Field | Type | Notes |
| --- | --- | --- |
| `title`* | string |  |

### ChatPage

Combines: `PageInfo`, inline fields

### Citation

| Field | Type | Notes |
| --- | --- | --- |
| `index`* | integer | The number shown in the answer text as [1], [2] and so on. |
| `document_id`* | string (uuid) |  |
| `document_name`* | string |  |
| `document_available`* | boolean | False once the document was deleted; the quote is then removed too. |
| `page`* | integer |  |
| `quote`* | string or null |  |

### Message

| Field | Type | Notes |
| --- | --- | --- |
| `id`* | string (uuid) |  |
| `chat_id`* | string (uuid) |  |
| `role`* | `user` \| `assistant` |  |
| `content`* | string | Markdown for assistant messages, without raw HTML. |
| `citations`* | array of Citation |  |
| `mentioned_document_ids`* | array of string (uuid) | Documents mentioned in a user message. Deleted documents are removed. |
| `incomplete`* | boolean | True if the answer was stopped or interrupted. |
| `created_at`* | string (date-time) |  |

### MessageCreate

| Field | Type | Notes |
| --- | --- | --- |
| `content`* | string |  |
| `mentioned_document_ids` | array of string (uuid) |  |
| `shelf_id` | string (uuid) | With no mentions, search only this shelf instead of the whole library. |

### MessagePage

Combines: `PageInfo`, inline fields

### ChatStream

Server-Sent Events. Each event has an `event:` name and a JSON `data:` line that matches the schema named in `ChatStreamEvent`.

Type: string

### ChatStreamEvent

The events of an answer stream, keyed by event name: `start` (StartEvent), `token` (TokenEvent), `citation` (Citation), `done` (DoneEvent), `error` (ErrorEvent).

One of: `StartEvent`, `TokenEvent`, `Citation`, `DoneEvent`, `ErrorEvent`

### StartEvent

| Field | Type | Notes |
| --- | --- | --- |
| `message_id`* | string (uuid) | Id of the assistant message being written. |
| `user_message_id`* | string (uuid) |  |

### TokenEvent

| Field | Type | Notes |
| --- | --- | --- |
| `text`* | string |  |

### DoneEvent

| Field | Type | Notes |
| --- | --- | --- |
| `message_id`* | string (uuid) |  |
| `tokens_in`* | integer |  |
| `tokens_out`* | integer |  |
| `incomplete`* | boolean |  |

### ErrorEvent

| Field | Type | Notes |
| --- | --- | --- |
| `code`* | string | `provider_unavailable` (the model could not be used) or `ai_limit_reached` (the day's AI allowance is used up; see `getModelStatus` for when it resets). |
| `message`* | string |  |

### PageInfo

| Field | Type | Notes |
| --- | --- | --- |
| `next_cursor`* | string or null | Null on the last page. |

