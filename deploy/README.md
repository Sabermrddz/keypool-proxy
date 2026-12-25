# keypool-proxy on a VPS (ngrok-only access)

Deploy the proxy on an always-on Linux VPS. The server binds to
`127.0.0.1` (private), and ngrok on the VPS provides the public
endpoint — the same pattern as your PC, so every client (main and bat
versions) talks to ngrok URLs only. No open ports, no domain purchase,
free HTTPS.

## What this folder adds

- `install.sh`          — one-shot installer (Node, ngrok, .env, services)
- `keypool-proxy.service`       — systemd unit template for the proxy
- `keypool-proxy-ngrok.service` — systemd unit template for the tunnel
- `env.example`         — server-tuned settings template (becomes `.env`)

The proxy code itself is the normal repo (`src/`, `tools/body-logger.js`,
`package.json`) — no copies, nothing to keep in sync.

## One-time VPS setup (about 10 minutes)

1. **Claim your free static ngrok domain** (makes the URL permanent
   instead of random on every restart):
   sign in at https://dashboard.ngrok.com → **Cloud Edge → Domains** →
   claim the free static domain. You'll get something like
   `mykeypool.ngrok-free.app`.

2. **Copy the repo to the VPS** (from your PC, in PowerShell):
   ```powershell
   scp -r C:\Users\sober\Desktop\hermes\keypool-proxy user@VPS_IP:keypool-proxy
   ```
   (`.env` and `bin/` are skipped by git but scp copies everything —
   fine either way; the installer only creates `.env` if missing.)

3. **SSH into the VPS and run the installer:**
   ```bash
   cd ~/keypool-proxy
   cp -n deploy/env.example .env   # create the settings file if missing
   nano .env        # set OPENCODE_API_KEY=oc_sk_... (and NGROK_AUTHTOKEN=...)
   sudo bash deploy/install.sh
   ```
   The installer:
   - installs Node.js 20 if missing (Debian/Ubuntu)
   - installs ngrok to `/usr/local/bin/ngrok` if missing
   - creates `.env` from the template with a **generated PROXY_API_KEY**
     if you don't have one (it prints the key — that's your static API key)
   - registers `NGROK_AUTHTOKEN` from `.env` with ngrok
   - installs and starts both systemd services (auto-restart, auto-start
     on boot)

   `NGROK_AUTHTOKEN` comes from
   https://dashboard.ngrok.com/get-started/your-authtoken

4. **Done.** Your static endpoint is:
   ```
   https://<your-static-domain>.ngrok-free.app/v1
   Authorization: Bearer <your PROXY_API_KEY>
   model: deepseek-v4.1-flash-free   (or any from /v1/models)
   ```
   Use it in every project — it never changes, and works with the same
   key whether the proxy runs on your PC (ngrok tunnel) or the VPS.

## Everyday operations

```bash
sudo systemctl status keypool-proxy          # is the proxy running?
sudo systemctl restart keypool-proxy         # after editing .env
sudo systemctl status keypool-proxy-ngrok    # is the tunnel running?
sudo journalctl -u keypool-proxy -f          # live proxy logs
sudo journalctl -u keypool-proxy-ngrok -f    # live tunnel logs (has the URL)
```

The public URL also shows in `dashboard.ngrok.com` → Events, or via
`curl http://127.0.0.1:4040/api/tunnels` **on the VPS** (ngrok's local
inspection port — not public).

## Changing settings later

Edit `.env` on the VPS (`nano ~/keypool-proxy/.env`), then
`sudo systemctl restart keypool-proxy`. Settings that matter most:

| Setting | Meaning |
|---|---|
| `OPENCODE_API_KEY` / `OPENCODE_API_KEYS` | OpenCode account key(s); comma-separated list = quota failover pool |
| `PROXY_API_KEY` | the Bearer password your clients send (already generated for you) |
| `DEFAULT_MODEL` | model used when a client names none |
| `NGROK_AUTHTOKEN` | ngrok account token (read once by the installer) |
| `NGROK_DOMAIN` | your static domain — set it, then re-run `sudo bash deploy/install.sh` to bake it into the tunnel |

## Notes

- The installer assumes **Debian/Ubuntu**. On other distros, install
  Node.js ≥ 18 and ngrok yourself, then re-run it — it skips what exists.
- Free ngrok: fine for personal use; occasional reconnects happen
  (seconds of downtime). A static domain removes the URL churn.
- `HOST=127.0.0.1` in `.env` is correct here on purpose: only ngrok
  (same machine) may reach the server directly; the internet reaches
  it through the tunnel.
- Verify after deploying: `curl http://127.0.0.1:8787/health` on the
  VPS should return `{"ok":true,...}`.