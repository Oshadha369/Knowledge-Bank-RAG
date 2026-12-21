# Running the beta from your own computer (free only)

Decided 20 December 2026 (DESIGN.md D-65): **no paid plan anywhere.** The web app is on Vercel
Hobby. The API, the worker and the queue store run on your computer in Docker. A free tunnel
gives the API a public https address. Supabase, Cloudflare R2, Gemini and Sentry stay on their
free tiers.

```text
browser -> Vercel (web) -> https tunnel address -> your computer: API + worker + Valkey (Docker)
                                                    |-> Supabase (database, sign-in)
                                                    |-> Cloudflare R2 (files)
                                                    '-> Gemini (models)
```

> A fixed-address alternative that does not need your computer, prepared but not deployed: see
> [oracle-deployment.md](oracle-deployment.md).

## What this means in practice

- **Your computer must be on, awake and online** whenever someone uses the app. When it sleeps,
  the app shows its "cannot reach the server" message.
- **Supabase free projects pause after about a week without use.** Open the project in the
  dashboard and restore it if it paused.
- **Gemini free key, personal use** (DESIGN.md D-69). Google may use what a free key receives. The
  owner accepts that for their own books. Do not invite other people to upload their documents
  while the free key is in use; that would need a new decision.
- Free-tier limits change. Read each service's current page before you rely on it.
- A merge into `main` deploys the web app on Vercel by itself (DESIGN.md D-71). Nothing else does:
  the API and the worker start only when you start them (D-19).

## 1. Fill `apps/api/.env`

Same values as in [accounts-setup.md](accounts-setup.md). `compose.beta.yaml` reads this file
and sets only what must differ inside Docker: the Valkey address (`valkey://cache:6379/0`), the
interactive API pages off, and trust for the tunnel's forwarded address.

Set `KB_CORS_ORIGINS` to your Vercel address (no trailing slash). Keep `http://localhost:3000`
too, separated by a comma, if you also test locally. Leave `KB_STORAGE_PUBLIC_ENDPOINT` unset
(it points signed links at a local store and breaks uploads against R2).

## 2. Migrate the database (once, and after each schema change)

From `apps/api`, with `KB_MIGRATION_DATABASE_URL` set (owner role):

```bash
python -m uv run alembic upgrade head
```

## 3. Start and stop the stack

From the repository root:

```bash
docker compose -f compose.beta.yaml up -d --build   # start (first build takes several minutes)
docker compose -f compose.beta.yaml ps               # api and cache should be healthy
docker compose -f compose.beta.yaml logs -f worker   # look for "Listening on ingestion"
docker compose -f compose.beta.yaml down             # stop (the queue is kept in a volume)
```

The API listens only on `127.0.0.1:8000`; the tunnel is the only way in from outside.
Check locally: `http://127.0.0.1:8000/api/v1/health` shows `{"status":"ok"}`.

## 4. Give the API a public address (pick one)

The web app is built with the API address inside it (`NEXT_PUBLIC_API_BASE_URL`), so **an address
that changes every run means a new Vercel build every run.** Prefer a stable address.

| Option | Address | Stable? | Notes |
| --- | --- | --- | --- |
| **Tailscale Funnel** (recommended) | `https://<computer>.<tailnet>.ts.net` | Yes, as long as the computer name and tailnet stay | Free Personal plan. Only ports 443, 8443 and 10000 are public. Bandwidth is limited by Tailscale (the numbers are not published). Not tested here |
| **ngrok free** | one `*.ngrok-free.app` address given to your account | Yes (one per account) | Free plan has monthly caps and a browser warning page on first visit that can break API calls from a web app (not tested; check current limits). Custom domains are paid: not allowed |
| **Cloudflare quick tunnel** | `https://<random words>.trycloudflare.com` | **No**: new every run | Tested here: health, sign-in check, CORS and forwarded addresses worked. Good for a one-off test. A named tunnel needs your own domain, which is not free |

### Tailscale Funnel (steps; not run here)
1. Create a free account at tailscale.com and install Tailscale on this computer. Sign in.
2. In the admin console, turn on HTTPS certificates (DNS page) and allow Funnel for this device
   (Access controls: the `funnel` node attribute). Tailscale's Funnel page lists the exact steps.
3. In a terminal: `tailscale funnel --bg 8000`. It prints your address, like
   `https://mypc.tail1234.ts.net`. Stop it with `tailscale funnel reset`.
4. Check `<address>/api/v1/health` from your phone on mobile data (not your Wi-Fi).

### Cloudflare quick tunnel (steps; tested)
```bash
winget install Cloudflare.cloudflared          # once
cloudflared tunnel --url http://127.0.0.1:8000  # prints https://....trycloudflare.com
```
Stop it with Ctrl+C. Uninstall: `winget uninstall Cloudflare.cloudflared`.

## 5. Point everything at the address

Do this once for a stable address, and **again every time the address changes**:

1. **Vercel > project > Settings > Environment Variables:** `NEXT_PUBLIC_API_BASE_URL` =
   `<address>/api/v1`. Then **redeploy** (the value is baked in at build time).
2. **`apps/api/.env`:** `KB_CORS_ORIGINS` = the Vercel address. Then
   `docker compose -f compose.beta.yaml up -d` to restart the API.
3. **Supabase > Authentication > URL Configuration:** Site URL and Redirect URLs = the **Vercel**
   address (not the tunnel).
4. **Cloudflare R2 > bucket > Settings > CORS:** `AllowedOrigins` includes the **Vercel**
   address (browsers upload straight to R2).

Only items 1 and 2 involve the tunnel address. The Vercel address is what 3 and 4 need.

## 6. Check it end to end

From your phone or another network, open the Vercel address: sign up, sign in, create a shelf,
upload a small test book, wait for "ready", ask a question and check the answer has a page
citation. Then look at `docker compose -f compose.beta.yaml logs api worker` for errors, and at
Sentry for events.

## Why a Docker setup and not a hosted API

Hosted free plans were checked on 20 December 2026: Render has no free background worker, and its
free web service sleeps after 15 minutes idle; Koyeb's free instance is 512 MB, too small for
the worker's document conversion. Oracle's Always Free allowance was reported to have been cut and
was not verified. None of these is needed for a beta of a few people.
