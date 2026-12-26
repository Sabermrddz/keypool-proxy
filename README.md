# OpenCode inference proxy (keypool-proxy)

A small Node.js proxy that accepts OpenAI-compatible chat requests from any
downstream client (currently the DeepSeek Harness web GUI) and relays them to
the opencode.ai inference gateway **as an OpenCode CLI client** ("envelope
mode"), so client-gated free-tier models work from non-OpenCode harnesses.

```text
Harness ── OpenAI-compatible HTTP ──> keypool-proxy ── OpenCode CLI envelope ──> opencode.ai gateway
                                       (identity headers + CLI system prompt    (serves the model, e.g.
                                        + core-first tool assembly + minted      deepseek-v4.1-flash-free)
                                        session ids + rotation + rewriting)
```

Why the envelope exists: opencode.ai restricts free-tier chat models
(`opencode/*-free`) to requests made from OpenCode itself — direct requests
from other clients are rejected (historically HTTP 403, later the misleading
429 `FreeUsageLimitError`). The proxy reproduces the CLI's per-request client
identity upstream; everything else about the OpenAI-compatible contract is
passed through. The full build story, the proven gateway rules, and the
verification evidence live in **[REPORT.md](REPORT.md)**; the upstream
protocol reference is **[how-opencode-communicates.md](how-opencode-communicates.md)**.

## Run

1. Copy `.env.example` to `.env` and set `OPENCODE_API_KEY` (your opencode
   account key; session ids are minted locally, so nothing needs to be
   captured from a CLI run — see `.env` comments).
2. Start the proxy: `npm start` (listens on `127.0.0.1:8787`, envelope mode).
3. In Harness, configure an OpenAI-compatible provider:
   - Base URL: `http://127.0.0.1:8787/v1`
   - Model: an ID from `GET /v1/models` (e.g. `deepseek-v4.1-flash-free`)
   - API key: leave blank unless `PROXY_API_KEY` is configured.

There is no `opencode serve` process to run — the proxy talks straight to the
gateway.

To host it publicly (Heroku deploy checklist included), see
**[HEROKU.md](HEROKU.md)**.

## Endpoints

| Route | Purpose |
|---|---|
| `GET /health` | Proxy liveness |
| `GET /status` | Non-secret effective configuration and counters |
| `GET /v1/models` | Model list from the OpenCode inference catalog |
| `POST /v1/chat/completions` | OpenAI-compatible chat request (streaming and JSON) |

## Configuration

Environment variables override `config.json`; `.env` is loaded automatically.
The authoritative, commented file is `.env` itself; the important knobs:

| Setting | Default | Purpose |
|---|---|---|
| `HOST` / `PORT` | `127.0.0.1` / `8787` | Proxy listener |
| `OPENCODE_CLIENT_MODE` | `envelope` | `envelope` = speak as OpenCode CLI upstream; anything else = plain forward |
| `OPENCODE_INFERENCE_URL` | `https://opencode.ai/inference/openai/v1/chat/completions` | Chat Completions endpoint |
| `OPENCODE_MODELS_URL` | `https://opencode.ai/inference/v1/models` | Model list endpoint |
| `OPENCODE_API_KEY` | empty | Account API key sent as Bearer upstream (`OPENCODE_ENVELOPE_AUTH=true`) |
| `OPENCODE_API_KEYS` | empty | Comma-separated pool of account keys; takes precedence over `OPENCODE_API_KEY`. Quota 429s cool the used key and rotate to the next; 401/403 marks a key bad (see Key rotation below) |
| `OPENCODE_KEY_COOLDOWN_MS` | `60` | Cooldown (seconds) applied to a quota-cooled key when the gateway sends no `Retry-After` |
| `OPENCODE_MAX_TOOLS` | `0` | Safety valve for the upstream tools array; `0` = no cap (the real traps are tool *shape*, not count — see REPORT.md) |
| `DEFAULT_MODEL` | empty | Used when the client omits `model` |
| `SESSION_MINT` | `true` | Mint opencode-format session ids locally (default; no CLI capture needed). `false` = legacy harvest mode below |
| `SESSION_ROTATE_RETRIES` | `5` | Session rotations after 429/5xx before giving up |
| `SESSION_IDS` | empty | Optional pinned session ids (comma separated); win over minting |
| `FALLBACK_SESSION_ID` | `ses_...` | **Legacy mode only:** session used when the log scan finds none |
| `GATEWAY_MAX_CONCURRENT` | `1` | Free tier allows ~1 concurrent generation; the proxy queues gateway calls |
| `PROXY_LOG_BODIES` | `true` | Capture incoming/upstream bodies to `log/bodies/` for diffing |
| `PROXY_API_KEY` | empty | Optional Bearer key required from downstream clients |
| `OPENCODE_TIMEOUT_MS` | `180000` | Upstream request timeout |

Keep `HOST=127.0.0.1` when Harness runs on the same machine. If you bind the
proxy to a network interface, set `PROXY_API_KEY` and require clients to send
it as a Bearer token.

## Key rotation (N accounts)

Free-tier quota is charged **per account**, and an account is identified by
its API key — session-id rotation alone cannot beat a real quota wall. With
several opencode accounts, list their keys comma-separated in
`OPENCODE_API_KEYS` (or `apiKeys` in `config.json`):

- Every upstream attempt sends one key as Bearer. A quota-flavoured 429
  (`FreeUsageLimitError`) cools that key down (default 60s — the gateway's
  `Retry-After` header wins when present, capped at 1h) and the next attempt
  rotates to the next key, with a fresh session id (keys and sessions are
  independent).
- 401/403 (revoked or typo'd key) marks a key permanently bad: it is skipped
  until restart.
- When a request has tried every key, the pool loops back (non-bad keys
  first); only when **all** keys are bad does the proxy answer 503
  `keys_exhausted` instead of burning attempts on rejected keys.
- Cooldowns are time-based and expire on their own — the pool recovers
  without a restart and naturally cycles 1..N..1.
- `GET /status` reports the pool as `apiKeys: { total, usable, cooling, bad,
  swaps, masked }` — keys are masked (`first8***last4`), never exposed whole.

A single `OPENCODE_API_KEY` keeps working exactly as before (a 1-key pool is
a no-op: the same key is retried, as in earlier versions).

## Public access (ngrok)

To let other people use the proxy over the internet, run **`start-public.bat`**
— it starts the proxy and an [ngrok](https://ngrok.com) tunnel, then prints a
public `https://<...>.ngrok-free.dev` URL. One-time setup per machine:

1. Put `ngrok.exe` (from <https://ngrok.com/download>) into the `bin/` folder.
2. Sign up free at ngrok.com, then register your token once:
   `bin\ngrok.exe config add-authtoken <token>` (the token is shown at
   <https://dashboard.ngrok.com/get-started/your-authtoken>).

**Always set `PROXY_API_KEY` in `.env` before going public** — every client
must then send it as `Authorization: Bearer <key>`. Caveats: the free ngrok
URL changes on every restart unless you claim a static domain (one free), and
the free tier's ~1 concurrent generation is shared by everyone using your URL.

## Troubleshooting aids

- `tools/probe-live.js` — replay a captured request through the running proxy
  (`--nostream`, `--real` flags); exits 0 on pass.
- `tools/verify-fix.js` — replay the real captured DSH request direct to the
  gateway (envelope assembly check).
- `tools/test-tool-args.js` — unit tests for the response argument rewriter.
- `tools/replay-bisect1..12.js` — the bisect experiments that proved the
  gateway rules (regression evidence).
- `tools/verify-mint.js` — re-mint every id in the real `opencode.db` and
   compare (mint algorithm verification, REPORT.md §11).
- `node test/smoke.js` — offline proxy test suite incl. mint-mode and N-key
  rotation.
- `npm run verify` — health + model-list smoke check.
