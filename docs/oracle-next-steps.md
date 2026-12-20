# Oracle Cloud: my next steps (checklist)

Written 20 December 2026 for the owner. This is the short, in-order version of
[oracle-deployment.md](oracle-deployment.md). Tick each box as you go. Never paste your private SSH
key, your `apps/api/.env` or any password into a chat or a commit.

## Where things stand

- [x] Oracle Cloud account created
- [x] Network created (`kb-vcn`, with a public subnet)
- [x] Ports 80 and 443 opened in the subnet's Security List (TCP 80, TCP 443, UDP 443)
- [ ] The machine (blocked by "Out of capacity" and then "Too many requests")
- [ ] DuckDNS name
- [ ] Machine firewall, swap, Docker
- [ ] Project started, Vercel pointed at it

The Vercel site and the Docker stack on your own computer are untouched and still work.

## Step 1. Create the machine (retry until it works)

Use the saved stack: menu, **Developer Services**, **Resource Manager**, **Stacks**, `kb-backend`,
**Apply**. If there is no stack, use Compute, Instances, **Create instance** with the settings below.

| Setting | Value |
| --- | --- |
| Name | `kb-backend` |
| Image | Canonical Ubuntu 24.04, **aarch64** (Arm) |
| Shape | Ampere **VM.Standard.A1.Flex**, **1 OCPU**, **4 GB** (if full, try **2 GB**; resize later) |
| Network | existing `kb-vcn`, the **Public** subnet, **Automatically assign public IPv4 address = on** |
| SSH keys | "Generate a key pair for me", then **Save private key** and keep the file safe |
| Boot volume | custom size **50 GB** |

When Oracle says "Out of capacity" or "Too many requests":

1. **Wait 10 to 15 minutes** between attempts. Do not click Create over and over.
2. Try a different **fault domain** each time: FAULT-DOMAIN-1, 2, 3, or none.
3. Try a smaller memory size (2 GB or 3 GB).
4. Try once or twice a day: early morning and evening. Capacity often appears within a day or two.
5. After a few days of failures, use the optional **automatic retry** below.

Do **not** upgrade to pay-as-you-go to get around this: it breaks the free-only rule.

When the machine says **Running**, copy its **Public IP address** from the instance page.

- [ ] Machine is Running. Public IP: ____________________
- [ ] Private key file saved at: ____________________

## Optional: automatic retry

The script `deploy/oracle/retry-create-instance.ps1` asks Oracle for the machine every 15 minutes or so,
until one is created. It cannot cost money: it only asks for the free Arm shape, refuses more than
2 OCPU or 12 GB, stops at the first success, retries only on "out of capacity", waits longer on
"too many requests", and gives up after 96 tries (about a day). **It has only been tested against a
pretend `oci` tool, never against the real Oracle.** Do a dry run first.

Use it only if the manual tries keep failing. It needs an Oracle API key, which gives a program
the same power as your login: keep `~/.oci` private, never share or commit it, and delete the key
in the Oracle console (profile, My profile, API keys) when the machine exists.

1. Install Oracle's command-line tool by following Oracle's
   [Get Started with the CLI](https://docs.oracle.com/en-us/iaas/Content/GSG/Tasks/gettingstartedwiththeCLI.htm).
2. Run `oci setup config` and answer its questions (it asks for your user OCID, tenancy OCID and
   region, and makes a key pair). Then in the console open your profile, **API keys**, **Add API
   key**, and paste the **public** key it made.
3. Test it: `oci iam region list` should print a list, not an error.
4. Collect these five values from the console (an OCID is a long text starting with `ocid1.`):

   | Value | Where |
   | --- | --- |
   | `-CompartmentId` | your tenancy OCID (profile menu, Tenancy) when you use the root compartment |
   | `-AvailabilityDomain` | Compute, Create instance, Placement: the name like `AbCd:EU-FRANKFURT-1-AD-1` |
   | `-SubnetId` | Networking, `kb-vcn`, the **public** subnet, OCID |
   | `-ImageId` | the Ubuntu 24.04 **aarch64** image for your region (Create instance, Image, details) |
   | `-SshPublicKeyFile` | the `.pub` file of your SSH key (never the private key) |

5. Dry run (prints the command, sends nothing), from `D:\Knowledge Bank RAG\deploy\oracle` in
   PowerShell:

   ```powershell
   .\retry-create-instance.ps1 -DryRun -CompartmentId <ocid> -AvailabilityDomain "<name>" `
     -SubnetId <ocid> -ImageId <ocid> -SshPublicKeyFile "C:\path\to\key.pub"
   ```

6. Remove `-DryRun` to start. Leave the window open (your computer must stay awake). Stop with
   Ctrl+C. When it says a machine was created, go on with Step 2.

If it stops with a message other than "no capacity", read the message and tell Claude the exact
words (not keys). Note that it will not start a second machine if one named `kb-backend` exists.

## Step 2. Get the DuckDNS name

1. Go to `duckdns.org` and sign in (Google, GitHub or similar).
2. In "domains" type a name, for example `kb-yourname`, and click **add domain**.
3. In "current ip" paste the machine's public IP and click **update ip**.
4. Your address is `kb-yourname.duckdns.org`. Check it later with `nslookup kb-yourname.duckdns.org`.

- [ ] DuckDNS name: ____________________.duckdns.org

## Step 3. Log in to the machine

In PowerShell on your computer (change the paths and IP). The first command stops Windows
refusing a key that other users could read:

```powershell
icacls "C:\path\to\ssh-key.key" /inheritance:r /grant:r "$($env:USERNAME):R"
ssh -i "C:\path\to\ssh-key.key" ubuntu@<public IP>
```

Answer `yes` to the fingerprint question. A prompt starting with `ubuntu@` means you are in.

## Step 4. Machine firewall, swap and Docker (run on the machine)

```bash
# open the web ports on the machine's own firewall
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p udp --dport 443 -j ACCEPT
sudo apt-get update && sudo apt-get install -y iptables-persistent && sudo netfilter-persistent save

# 2 GB of swap (a safety net for 4 GB of memory)
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab

# Docker and Git
sudo apt-get install -y ca-certificates curl git
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
exit
```

Log in again (Step 3), then check `docker compose version` prints a version.

- [ ] Firewall, swap and Docker done

## Step 5. Put the project on the machine

On the machine:

```bash
git clone https://github.com/Oshadha369/Knowledge-Bank-RAG.git
cd Knowledge-Bank-RAG
```

On your computer, copy your settings file to the machine (change the key path and IP). This file
holds secrets: do not open it in a chat or commit it.

```powershell
scp -i "C:\path\to\ssh-key.key" "D:\Knowledge Bank RAG\apps\api\.env" ubuntu@<public IP>:~/Knowledge-Bank-RAG/apps/api/.env
```

Back on the machine, check the settings and name the site:

```bash
chmod 600 apps/api/.env
nano apps/api/.env          # check the lines below, then Ctrl+O, Enter, Ctrl+X
echo "KB_DOMAIN=kb-yourname.duckdns.org" > .env
```

In `apps/api/.env` check:

- `KB_CORS_ORIGINS=https://knowledge-bank-rag.vercel.app` (one line, no trailing slash, nothing pasted twice)
- `KB_STORAGE_PUBLIC_ENDPOINT` is **not set**
- `KB_EMBEDDING_PROVIDER=gemini` and `KB_ANSWER_PROVIDER=gemini`

- [ ] Project and settings are on the machine

## Step 6. Start it

```bash
docker compose -f compose.oracle.yaml up -d --build     # first build takes 10 to 20 minutes on Arm
docker compose -f compose.oracle.yaml ps                # api and cache: healthy; caddy: running
docker compose -f compose.oracle.yaml logs -f worker    # look for "Listening on ingestion" (Ctrl+C to leave)
docker compose -f compose.oracle.yaml logs caddy        # look for a certificate being obtained
```

Open `https://kb-yourname.duckdns.org/api/v1/health` in a browser. It should show `{"status":"ok"}`.

If the certificate is not issued: check that the DuckDNS name points at the right IP, and that ports 80
and 443 are open in **both** the Security List and the machine firewall (Step 4).

- [ ] Health address works

## Step 7. Point Vercel at the new address (once)

1. Vercel, your project, **Settings**, **Environment Variables**.
2. Set `NEXT_PUBLIC_API_BASE_URL` to `https://kb-yourname.duckdns.org/api/v1`. Type **Config**, not Secret.
3. **Deployments**, latest, **Redeploy**.
4. Open `https://knowledge-bank-rag.vercel.app` on any device, sign in, upload a book, ask a question,
   and open **AI usage** in the menu.

- [ ] Vercel redeployed and the site works

## Step 8. Stop the PC copy

Only after Step 7 works. On your computer, in `D:\Knowledge Bank RAG`:

```powershell
docker compose -f compose.beta.yaml down
```

Also close any Cloudflare tunnel window (Ctrl+C).

- [ ] PC stack and tunnel stopped

## Everyday care (on the machine, in the project folder)

| Task | Command |
| --- | --- |
| What is running | `docker compose -f compose.oracle.yaml ps` |
| Recent errors | `docker compose -f compose.oracle.yaml logs --tail 100 api worker` |
| Update to the latest code | `git pull && docker compose -f compose.oracle.yaml up -d --build` |
| Restart | `docker compose -f compose.oracle.yaml restart` |
| Stop (data and certificate are kept) | `docker compose -f compose.oracle.yaml down` |
| Security updates (monthly) | `sudo apt-get update && sudo apt-get -y upgrade` |

## Watch out for

- **Idle reclamation:** Oracle may stop an Always Free machine it thinks is idle (CPU, network and, for
  Arm, memory all low for 7 days). Read Oracle's e-mails. A stopped machine can usually be started again
  from the instance page.
- **Free only:** never click Upgrade or Pay as you go. Keep the 1-dollar budget alert from the account
  setup.
- **Supabase** free projects pause after about a week without use. Restore the project in its dashboard.
- **Gemini free key** is for your own books only (D-69), and has 1000 embedding requests a day.
- **If you recreate the machine,** its IP changes: update the DuckDNS "current ip" box.

## If you get stuck

Tell Claude the exact words of the error and which step you are on. Do not send keys, passwords or
the contents of `apps/api/.env`.
