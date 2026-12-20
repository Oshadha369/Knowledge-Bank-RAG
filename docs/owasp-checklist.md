# OWASP Top 10 checklist

Status of the API against the OWASP Top 10 (2021 list), from the code and the independent
security reviews of BE-3 to BE-9. "Evidence" names the test or file that backs the claim.
**This is a desk check of the code, not a penetration test**: nothing here was run against a
deployed system. Read it again on staging (go-live checklist).

| # | Risk | Status | Evidence and what is left |
| --- | --- | --- | --- |
| A01 | Broken access control | Covered in code | Every table has forced row-level security (migration 0001); the server signs in as a limited role; ownership tests for shelves, books, annotations, chats, export and deletion (`tests/db/test_security.py`, `tests/library/test_*`). Cross-user answers are 404, not 403. **Left:** the server must never be pointed at a superuser login (`.env.example` warns; a startup check is a possible step) |
| A02 | Cryptographic failures | Covered in code | Tokens verified with the project's published keys (ES256 and RS256 only, issuer and audience checked); no secrets in the repository (gitleaks on the full history, clean; the private specification files were removed from the history in the final audit); files only through short signed links. **Left:** TLS and database encryption depend on the host (go-live checklist) |
| A03 | Injection | Covered in code | ORM or bound parameters only; raw SQL (about ten `text()` call sites) uses fixed text with bound values (semgrep annotated); search text is built from letters and digits; prompts escape look-alike angle brackets; answers are never rendered as HTML (the web app blocks links, images and raw HTML) |
| A04 | Insecure design | Mostly covered | Threat-modelled per phase; daily question limit, request limits, per-person caps, answers saved however they end. **Left:** a recent sign-in is not required to delete an account; the data export is built in memory (DESIGN.md D-60) |
| A05 | Security misconfiguration | Needs checking on staging | Settings are validated at start; the web app sends a Content-Security-Policy and other security headers (D-66, checked against the real addresses only after the first deployment); CORS has no `*`; the API image runs without LibreOffice. **Left:** bucket CORS and lifecycle, set `KB_API_DOCS=false` in production, the client address behind a load balancer (the per-address limit uses the direct peer, so a proxy header setting is needed), `kb_app` can write `alembic_version`, Supabase Auth settings |
| A06 | Vulnerable and outdated components | Checked per phase | `trivy`, lock files, licence policy (CLAUDE.md section 9). **Left:** a scheduled scan and dependency update routine (runbook section 6); `pip-audit` was never run |
| A07 | Identification and authentication failures | Covered in code | Sign-in is Supabase's; the API verifies every request, limits requests per person and per address. **Left:** a token stays valid until it expires after sign-out; Supabase password and confirmation settings are set on the real project |
| A08 | Software and data integrity failures | Mostly covered | Locked dependencies, base image digest pinned for the local file store only, uploads checked by type and size and copied only after the check; documents are untrusted data, never instructions. **Left:** one real citation keeps a whole answer, so a planted instruction in a document could steer an answer's words (DESIGN.md section 9.6) |
| A09 | Security logging and monitoring failures | Partly covered | Structured logs with request ids and no request bodies, answers, prompts or keys. Sentry error tracking is built in and scrubbed (D-64), switched on by `KB_SENTRY_DSN`. **Left:** no Sentry project is connected yet, nobody is alerted, and uptime checks need a host |
| A10 | Server-side request forgery | Covered in code | The only outbound calls go to the Supabase project, the file store and Google, built from settings that are validated (host only, https, no redirects followed with a key); nothing fetches an address a person supplies |

Also checked: file uploads (type allow-list, size, generated names, never executed), rate
limiting, error messages (friendly, no internals), account deletion and data export (NFR-004).
