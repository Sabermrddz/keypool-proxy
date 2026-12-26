# Deploying to Heroku

The proxy is a zero-dependency Node.js app (no `npm` packages beyond Node itself),
so a Heroku deploy takes about 5 minutes.

## Prerequisites

- Heroku CLI installed and you are logged in: `heroku login`
- A Heroku account **with a paid plan** — Heroku has no free dynos anymore
  (Hobby is about $5/month, billed after a free trial).
- Node >= 18 — already declared in `package.json` (`engines`), Heroku respects it.

## 1. Create the app

```sh
heroku create keypool-proxy
```

(Pick any name you like; the command prints the git URL it created.)

## 2. Set the config vars

Heroku never sees your local `.env` file (it is gitignored on purpose), so every
setting must be set as a Heroku config var. This exact set reproduces the local
setup:

```sh
heroku config:set -a keypool-proxy \
  HOST=0.0.0.0 \
  OPENCODE_ENVELOPE_AUTH=true \
  OPENCODE_API_KEY=oc_sk_PASTE_YOUR_KEY \
  DEFAULT_MODEL=deepseek-v4.1-flash-free \
  SESSION_ROTATE_RETRIES=5 \
  PROXY_API_KEY=PASTE_A_CLIENT_PASSWORD
```

Why each one matters:

| Var | Why |
|---|---|
| `HOST=0.0.0.0` | **Required.** The default binds to `127.0.0.1`, which Heroku's router cannot reach. Without it the app deploys but every request fails. |
| `OPENCODE_ENVELOPE_AUTH=true` | **Required.** The code default is `false`, which would send requests to OpenCode *without* your account key. Your local `.env` sets this to `true`. |
| `OPENCODE_API_KEY` | Your OpenCode account key. For multi-account failover use `OPENCODE_API_KEYS=k1,k2,k3` (comma-separated) instead — the proxy then rotates accounts automatically on quota errors. |
| `DEFAULT_MODEL` | Model used when a client does not name one. |
| `SESSION_ROTATE_RETRIES` | Matches your local tuning (default is 3). |
| `PROXY_API_KEY` | The password your clients must send as `Authorization: Bearer ...`. **Never leave this empty** — the app is public. |

Not set on purpose: `PORT` (Heroku provides it), `PROXY_LOG_BODIES` (debug-only;
off by default, and Heroku's disk is wiped on every restart), URLs/timeouts
(defaults already match your `.env`).

## 3. Deploy

```sh
git push heroku main
```

## 4. Verify

```sh
heroku open /health          # should print {"ok":true,...}
```

Or from anywhere:

```sh
curl https://YOUR_APP.herokuapp.com/health
curl https://YOUR_APP.herokuapp.com/v1/chat/completions \
  -H "Authorization: Bearer PROXY_API_KEY" -H "Content-Type: application/json" \
  -d "{\"model\":\"deepseek-v4.1-flash-free\",\"messages\":[{\"role\":\"user\",\"content\":\"ping\"}]}"
```

## Day-2 operations

```sh
heroku logs --tail -a keypool-proxy     # live logs (startup lines confirm key pool + session minting)
heroku ps -a keypool-proxy              # dyno status
heroku config:set -a keypool-proxy KEY=new-value   # change a setting, dyno restarts automatically
heroku restart -a keypool-proxy
```

## Troubleshooting

- **App deploys but every request errors (H10/R14)** → `HOST=0.0.0.0` is missing.
- **401/403 from the gateway in the logs** → `OPENCODE_API_KEY` wrong or revoked.
- **Clients get 401 from the proxy** → they are not sending the right `PROXY_API_KEY`.
- **429 `FreeUsageLimitError` reaching clients** → the account quota is genuinely
  exhausted; the proxy already retried with backoff and key rotation. Add more
  accounts via `OPENCODE_API_KEYS` or wait for the quota reset.

## Security note

An old capture file (`tools/oc-capture-full.json`, committed in the early `demo`
commit) contained the live OpenCode API key in plain text, and this repo is
public. The file is now untracked and gitignored, **but the key still exists in
old git history — rotate it** in your OpenCode account and put the new key in
the Heroku config var (and local `.env`). After rotation, the copy in history is
dead and harmless.
## Live deployment

- **App**: `keypool-proxy` (Heroku account `sabermrddz@gmail.com`)
- **Endpoint**: https://keypool-proxy-7a1527b15b1c.herokuapp.com
- **Dyno**: 1x web, Basic (Standard-1X) - `heroku ps` shows `web (Basic)`
- **Deployed**: 2026-12-26, Node 26.15.1 (Heroku-24 stack), release v4
- **Config vars** (set via `heroku config:set`): `HOST=0.0.0.0`,
  `OPENCODE_ENVELOPE_AUTH=true`, `OPENCODE_API_KEYS=<5-key comma list>`,
  `DEFAULT_MODEL=deepseek-v4.1-flash-free`, `SESSION_ROTATE_RETRIES=5`,
  `PROXY_API_KEY=<client Bearer key>` (kept out of this file on purpose)
- **Redeploy**: `git push heroku main` from this directory
- **Logs**: `heroku logs -a keypool-proxy -t`
