# Frontend acceptance (FE-13)

Every requirement of the SRS (version 1.0 draft, 9 December 2026) that the frontend can show, with the evidence for it, the test report, and what is still the owner's to decide. Requirement numbers are the SRS ones.

The app runs in **sample mode**: a mock in the browser stands in for the backend. "Shown" means shown against that mock. Nothing here proves real sign-in, file conversion, search or AI answers.

## 1. Requirement checklist

**Result** — **Shown**: demonstrated by the tests named. **Part**: the screens work, something behind them waits for the backend or a decision. **Not built**.

Browser tests are in `apps/web/e2e/`; component and mock tests sit beside the code in `apps/web/src/`.

### Account and access

| ID                                   | Priority | Result | Evidence and notes                                        |
| ------------------------------------ | -------- | ------ | --------------------------------------------------------- |
| FR-001 Register and sign in          | Must     | Part   | `acceptance.spec`, `auth.spec`. Sample accounts only      |
| FR-002 Social sign-in                | Should   | Part   | `auth.spec`: the Google button signs in a sample account  |
| FR-003 Sign out, reset, verify email | Must     | Part   | `auth.spec`. No email is sent; the code is fixed          |
| FR-004 Name and storage use          | Should   | Shown  | `auth.spec`, `account.test`                               |
| FR-005 Delete account and data       | Must     | Part   | `auth.spec`, `account.test`. Real erasure is backend work |

### Shelves and books

| ID                                                    | Priority | Result    | Evidence and notes                                                                                                                                   |
| ----------------------------------------------------- | -------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-010 Create, rename, recolor, delete shelves        | Must     | Shown     | `shelves.spec`, `shelves.test`                                                                                                                       |
| FR-011 Deleting a shelf says how many books           | Must     | Shown     | `shelves.spec`                                                                                                                                       |
| FR-012 Always-visible shelf navigation                | Must     | Shown     | `shelves.spec`. A "Shelves" menu button on small screens                                                                                             |
| FR-013 Reorder shelves                                | Could    | Shown     | `shelves.test`: Move up and Move down in a menu (D-29)                                                                                               |
| FR-014 Move a book                                    | Should   | Shown     | `books.spec`                                                                                                                                         |
| FR-020 Upload by drag and drop or picker; six formats | Must     | Shown     | `acceptance.spec` (all six, dropped), `uploads.spec`                                                                                                 |
| FR-021 Progress and status                            | Must     | Shown     | `uploads.spec`, `upload-dialog.test`                                                                                                                 |
| FR-022 Retry a failed book                            | Should   | Shown     | `books.spec`, `uploads.spec`                                                                                                                         |
| FR-023 Rename and delete; deletion removes references | Must     | Part      | `acceptance.spec`, `documents.test` (annotations). Past answers stay and say "book deleted" (D-23). Erasing the file and search data is backend work |
| FR-024 Download the original                          | Must     | Part      | `books.spec`. The mock keeps only PDF originals                                                                                                      |
| FR-025 Refuse wrong types and sizes clearly           | Must     | Shown     | `acceptance.spec`, `uploads.spec`, `validate-file.test`                                                                                              |
| FR-026 Search names                                   | Should   | Shown     | `books.spec`                                                                                                                                         |
| FR-027 Search inside text                             | Could    | Not built | Deferred unless requested (PLAN)                                                                                                                     |

### Viewer and marks

| ID                                                     | Priority | Result | Evidence and notes                                                                                 |
| ------------------------------------------------------ | -------- | ------ | -------------------------------------------------------------------------------------------------- |
| FR-030 Open in the same page, full width               | Must     | Shown  | `viewer.spec`, `acceptance.spec`                                                                   |
| FR-031 Zoom, fit to width, pages                       | Must     | Shown  | `viewer.spec`                                                                                      |
| FR-032 Highlight in colors and remove                  | Must     | Shown  | `annotations.spec`                                                                                 |
| FR-033 Note on a highlight                             | Must     | Shown  | `annotations.spec`, `acceptance.spec`                                                              |
| FR-034 Bookmarks                                       | Must     | Shown  | `annotations.spec`                                                                                 |
| FR-035 Free-form notes                                 | Must     | Shown  | `annotations.spec`                                                                                 |
| FR-036 Remember page and zoom                          | Should   | Shown  | `viewer.spec`, `acceptance.spec`                                                                   |
| FR-037 Word, Excel, PowerPoint through a PDF rendition | Must     | Part   | `acceptance.spec`: they open in the viewer, showing a **stand-in PDF**. Conversion is backend work |

### Assistant

| ID                                                               | Priority | Result | Evidence and notes                                                                                        |
| ---------------------------------------------------------------- | -------- | ------ | --------------------------------------------------------------------------------------------------------- |
| FR-040 Chat button bottom right; panel on the right half         | Must     | Shown  | `acceptance.spec`. Half is the starting width; it can be dragged                                          |
| FR-041 Book left, chat right                                     | Must     | Shown  | `acceptance.spec`, `viewer.spec`                                                                          |
| FR-042 Several chats: switch, rename, delete                     | Must     | Shown  | `conversations.spec`                                                                                      |
| FR-043 Answers only from the person's books, says when not found | Must     | Part   | `chats.test`, `answers.test`. The wording and the "not found" screen are shown; the answering is scripted |
| FR-044 Mention books with @                                      | Must     | Shown  | `chat.spec`, `acceptance.spec`                                                                            |
| FR-045 Streaming                                                 | Should   | Shown  | `chat.spec`                                                                                               |
| FR-046 Citations that open the page                              | Must     | Part   | `chat.spec`, `acceptance.spec`. Uploaded books are cited at page 1                                        |
| FR-047 Follow-ups use earlier context                            | Must     | Part   | `chats.test`. Imitated by the mock; real rewriting is backend work                                        |
| FR-048 Stop, write again, copy                                   | Should   | Shown  | `chat.spec`, `chat.test`                                                                                  |
| FR-049 Whole library or current shelf                            | Must     | Shown  | `chat.spec`                                                                                               |

### Limits and behavior

| ID                                    | Priority | Result | Evidence and notes                                                                    |
| ------------------------------------- | -------- | ------ | ------------------------------------------------------------------------------------- |
| FR-050 Limits and remaining allowance | Must     | Part   | `auth.spec` (account page), `uploads.spec`, `chat.spec`. The server must enforce them |
| FR-051 Friendly errors                | Must     | Shown  | Failure tests in every area; `shared-components.test`                                 |
| FR-052 Status right after leaving     | Must     | Part   | `uploads.spec`: right after a reload. Real background processing is backend work      |

### Interface and quality

| ID                                                                                    | Priority | Result         | Evidence and notes                                                                                                                            |
| ------------------------------------------------------------------------------------- | -------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 4.1 Light theme, large labeled icons, 44 px targets                                   | —        | Part           | `design.spec`, `shelves.spec`, `viewer.spec`. The title link on a book card is 25 px tall (its Open button is full size)                      |
| 4.1 Books as a grid of **covers** or a list                                           | —        | Part           | Cards show a file-type icon, not a cover picture. See section 3                                                                               |
| 4.1 Draggable split; full-screen chat on small screens; empty states; first-use guide | —        | Shown          | `shelves.spec`, `chat.spec`, `layout.spec`                                                                                                    |
| NFR-001 Loads under 2 s                                                               | Should   | Part           | Measured in FE-12 on a local server with a simulated 10 Mbit/s line: 0.9 to 1.6 s, one first visit 2.06 s. First-token time needs the backend |
| NFR-004 Export and delete data                                                        | Must     | Part           | `auth.spec`. "Not used to train models" is a provider question (Q-04)                                                                         |
| NFR-005 A first-time user needs no instructions                                       | Must     | **Not proven** | `acceptance.spec` follows only what is on screen, but only a test with real people can show this                                              |
| NFR-006 WCAG 2.1 AA                                                                   | Should   | Part           | axe on the screens, keyboard tests. **No screen reader has been used**                                                                        |
| NFR-009 Strict typing, tests, lint, documented API                                    | Must     | Shown          | CI. Blocking merges is a GitHub branch setting the owner controls                                                                             |
| NFR-010 Latest Chrome, Edge, Firefox, Safari                                          | Must     | Part           | Every browser test in Chromium, Firefox and WebKit. Not run on real Edge, Safari or phones                                                    |

NFR-002, 003, 007, 008, 011 and 012 are backend requirements.

## 2. Test report

Run on 13 December 2026 on one Windows 11 computer.

| Check                                                        | Result                            |
| ------------------------------------------------------------ | --------------------------------- |
| Formatting, lint, typecheck, contract lint, production build | Pass                              |
| Generated API types match the contract                       | Pass                              |
| Unit and component tests                                     | 382 of 382 passed, in 36 files    |
| Browser and accessibility tests (Chromium, Firefox, WebKit)  | 332 of 333 passed on the full run |

The one failure was "a highlight is made, shown, kept after a reload, edited and deleted" in Chromium: the text of the first PDF page had not appeared within 5 seconds while all three engines were running. Run alone it passed 10 times out of 10. A few other tests have failed once in the same way under load in earlier runs; CI retries a failed browser test once.

The scripted run of the SRS acceptance criteria is `apps/web/e2e/acceptance.spec.ts`. It is automated, so it does not replace the usability test below.

Defects found and fixed in FE-13:

| Severity | Defect                                                                            | Fix                                                      |
| -------- | --------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Major    | The assistant opened at 40% of the width, not the half the SRS and DESIGN ask for | Starts at 50%. A width already saved on a device is kept |
| Major    | Words typed before the conversations had loaded disappeared                       | They now stay with the conversation that opens           |
| Major    | A book deleted after being chosen for a question stayed chosen                    | The question box drops books that no longer exist        |

## 3. For the owner

1. **Usability test (needed for sign-off).** 3 to 5 people who have not seen the app, on their own devices. Ask each to: create an account (code `123456`), make a shelf, add a PDF, highlight a line, and ask a question about that book. Do not help. Note where they stop or ask.
2. **Screen reader pass.** NVDA or Narrator on Windows, VoiceOver on an iPhone: sign up, add a book, ask a question.
3. **Real browsers and phones.** Safari and Edge, one Android phone, one iPhone. In Firefox, also open the library of a new account: Playwright's Firefox crashes when an accessibility scan reads the getting-started guide, for a reason not found.
4. **Decide: book covers.** The SRS says "grid of covers"; the app shows type icons. Real covers need the backend to draw a picture of page 1, and a new field in the contract (now frozen). Recommendation: accept icons for version 1.
5. **Sign-off.** Sign-off closes the frontend. It does **not** approve backend work.

No preview deployment has been made.
