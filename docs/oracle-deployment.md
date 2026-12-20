# Hosting the backend on Oracle Cloud Always Free

Prepared 20 December 2026. **Nothing here has been run on Oracle Cloud.** D-19 still holds: no
deployment without the owner's say. The files were checked only on a Windows machine
(`docker compose config`); the first real start on the Oracle machine is untested.

Goal: the API, the worker (with LibreOffice) and Valkey run on one always-on free machine, with a
fixed free https address. The web app stays on Vercel; Supabase, Cloudflare R2, Gemini and Sentry
stay as they are. Your own computer is no longer needed, and neither is the Cloudflare tunnel.

```text
browser -> Vercel (web) -> https://<name>.duckdns.org -> Caddy -> API  -> Supabase, R2, Gemini
                                                              |-> worker (LibreOffice)
                                                              '-> Valkey (queue, counters)
```

Files: [compose.oracle.yaml](../compose.oracle.yaml) and [deploy/Caddyfile](../deploy/Caddyfile).

## Read this before you start

Free-tier rules change. Check the current page: [Always Free
resources](https://docs.oracle.com/iaas/Content/FreeTier/resourceref.htm).

- **Allowance:** user reports from 2026 say the Arm machine is limited to 2 CPUs and 12 GB, not the
  older 4 CPUs and 24 GB. 1 OCPU and 4 GB are enough for this app (the compose file limits the API to 1 GB and the worker to 2 GB); that leaves the rest of the allowance for other projects.
- **Idle reclamation:** Oracle may reclaim an Always Free instance it judges idle (a community post
  quoting the policy names memory use under 10% over 7 days for Arm machines). This app is light, so
  it may count as idle. Read Oracle's policy and watch for e-mails from Oracle.
- **Capacity:** creating an Arm machine can fail with "out of capacity". Retry later. The home
  region cannot be changed after sign-up.
- **Sign-up** asks for a card for identity checks. Do not upgrade to pay-as-you-go: your rule is
  free only. (Not verified here: whether your country needs a card.)
- **Gemini free key, personal use** (D-69) is unchanged. Do not invite other people to upload their
  books.

## 1. Create the machine

1. Create an Oracle Cloud account (Always Free) and choose your home region carefully.
2. Compute > Instances > Create instance:
   - Image: **Ubuntu 24.04** (the Arm "aarch64" build is fine: every image used here has an Arm
     build).
   - Shape: **Ampere A1 Flex**, 1 OCPU and 4 GB (add 2 GB of swap, see below). If Arm is out of capacity, the free **AMD
     Micro** (1 GB) is too small for the worker: do not use it.
   - Boot volume: 50 GB (free allowance is 200 GB in total).
   - Add your SSH public key (or let Oracle create one and download it; keep it private).
3. Note the machine's **public IP address**.

## 2. Open only the ports you need

In the machine's subnet **Security List** (Networking > Virtual cloud networks > your network >
Subnet > Security List), add ingress rules from `0.0.0.0/0` (TCP) for ports **80** and **443**.
Port 22 (SSH) is already there; if your home address is fixed, limit it to that address.

Ubuntu images from Oracle also ship a firewall. Open the same ports on the machine:

```bash
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p udp --dport 443 -j ACCEPT
sudo apt-get install -y iptables-persistent && sudo netfilter-persistent save
```

Do **not** open 8000, 6379 or any other port: Valkey and the API have no published ports.

## 3. Get a free name for the machine

Caddy needs a name, not a bare IP address, to get a free certificate.

1. Sign in at [duckdns.org](https://www.duckdns.org) and create a name, for example
   `kb-yourname.duckdns.org`.
2. Set its **current ip** to the machine's public IP. (Oracle keeps a reserved or ephemeral public
   IP while the machine runs; if you ever recreate the machine, update the name.)
3. Wait a minute, then `nslookup kb-yourname.duckdns.org` should show that IP.

## 4. Install Docker on the machine

First add 2 GB of swap, a safety net for a 4 GB machine:

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

Then Docker:

```bash
ssh ubuntu@<public IP>
sudo apt-get update && sudo apt-get install -y ca-certificates curl git
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER && exit      # log in again so the group applies
docker compose version                      # must print a version
```

## 5. Put the project and its settings on the machine

```bash
git clone https://github.com/Oshadha369/Knowledge-Bank-RAG.git
cd Knowledge-Bank-RAG
```

Create **`apps/api/.env`** on the machine with the same values you use today (see
[accounts-setup.md](accounts-setup.md)); copy it with `scp` from your computer instead of typing it:

```powershell
scp "D:\Knowledge Bank RAG\apps\api\.env" ubuntu@<public IP>:~/Knowledge-Bank-RAG/apps/api/.env
```

Then on the machine:

```bash
chmod 600 apps/api/.env
nano apps/api/.env
```

Check these lines in `apps/api/.env`:

| Setting | Value |
| --- | --- |
| `KB_CORS_ORIGINS` | `https://knowledge-bank-rag.vercel.app` (no trailing slash; add `http://localhost:3000` only if you test locally) |
| `KB_VALKEY_URL` | anything: `compose.oracle.yaml` overrides it with `valkey://cache:6379/0` |
| `KB_STORAGE_PUBLIC_ENDPOINT` | **not set** (it breaks uploads against R2) |
| `KB_EMBEDDING_PROVIDER`, `KB_ANSWER_PROVIDER` | `gemini`, as now |

Then give Caddy the name, in a file called `.env` in the **repository root** (git-ignored):

```bash
echo "KB_DOMAIN=kb-yourname.duckdns.org" > .env
```

## 6. Migrate the database (only if the schema changed)

Your Supabase database is already migrated by the current setup. After a future schema change, run
the migration from your own computer as described in [beta-hosting.md](beta-hosting.md), section 2.

## 7. Start it

```bash
docker compose -f compose.oracle.yaml up -d --build   # first build: 10 to 20 minutes on Arm
docker compose -f compose.oracle.yaml ps              # api and cache: healthy; caddy: running
docker compose -f compose.oracle.yaml logs -f worker  # look for "Listening on ingestion"
docker compose -f compose.oracle.yaml logs caddy      # look for "certificate obtained"
```

Check from any computer: `https://kb-yourname.duckdns.org/api/v1/health` shows `{"status":"ok"}`.
If the certificate is not issued, the usual causes are the name pointing at the wrong IP or ports
80 and 443 not open in **both** the Security List and the machine's firewall.

## 8. Point Vercel at it (once; the address no longer changes)

1. Vercel > project > Settings > Environment Variables: `NEXT_PUBLIC_API_BASE_URL` =
   `https://kb-yourname.duckdns.org/api/v1` (type **Config**, not Secret).
2. Deployments > latest > **Redeploy** (the value is built into the site).
3. Supabase and R2 settings stay as they are (they use the Vercel address).
4. Open the Vercel address on any device, sign in, upload a book and ask a question. Check
   "AI usage" in the menu too.

Then stop the beta stack and the tunnel on your computer:
`docker compose -f compose.beta.yaml down`, and Ctrl+C in the tunnel window.

## Daily care

| Task | Command (on the machine, in the repository folder) |
| --- | --- |
| See what is running | `docker compose -f compose.oracle.yaml ps` |
| Read errors | `docker compose -f compose.oracle.yaml logs --tail 100 api worker` |
| Update to the latest code | `git pull && docker compose -f compose.oracle.yaml up -d --build` |
| Restart | `docker compose -f compose.oracle.yaml restart` |
| Stop (the queue and certificate are kept) | `docker compose -f compose.oracle.yaml down` |
| Security updates | `sudo apt-get update && sudo apt-get -y upgrade` every month or so |

Backups of the database still run as described in [runbook.md](runbook.md); nothing changes
because the database stays on Supabase. Supabase free projects pause after about a week without use.

## Why these choices

- **Caddy** (Apache-2.0) gets and renews the certificate on its own, and is told not to hold back
  streamed chat answers (`flush_interval -1`), which a quick tunnel does not support.
- **No published ports** except 80 and 443 on Caddy. The API's `FORWARDED_ALLOW_IPS=*` is safe only
  because nothing but Caddy can reach it; do not add a `ports:` entry to `api`.
- **Memory limits** (API 1 GB, worker 2 GB) keep one runaway conversion from taking the machine.
- **Valkey keeps its data** (`--appendonly yes`, volume `cache-data`), so queued books and the AI
  usage count survive a restart.
- **Arm:** the Python, Valkey, Caddy and `uv` images and the PDF library all have Arm builds. Not
  verified here: a full build on Arm. If a package fails to build, the log names it.

## Not verified

- A real build and start on Oracle Cloud (Arm or x86).
- Certificate issue for a DuckDNS name from this machine.
- Chat streaming through Caddy end to end (the setting is the documented one for streaming).
- Oracle's current free limits and idle rules at the time you sign up.
