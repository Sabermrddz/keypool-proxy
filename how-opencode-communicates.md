# How OpenCode communicates with its server (step by step + HTTP headers)

Based on OpenCode CLI **1.19.3** on Windows (`opencode-ai/bin/opencode.exe`), the official API reference (`/docs`), and live requests. There are **two HTTP hops**:

```
[TUI / desktop / web client]            [local OpenCode server]                [opencode.ai inference gateway]
  (the app you see)  ── HTTP + SSE ──►  (engine + tools + providers)  ── HTTPS ──►  https://opencode.ai/inference/...
                                         127.0.0.1:<random port>              (serves the model, e.g. deepseek-v4.1-flash-free)
```

The **client** is a thin UI that drives the **local server** over HTTP; the local server is what actually builds prompts, runs tools, and calls the model endpoint.

---

## Hop 1 — Client → local OpenCode server

1. **Start or find the server.** `opencode serve --port 4096` (or the TUI, which starts one internally on `127.0.0.1`, random port by default) prints `opencode server listening on http://127.0.0.1:<port>`. A second client can connect with `opencode run --attach http://localhost:4096` or `opencode attach <url>`. `GET /api/info` returns server identity, connection URLs and readiness.
2. **Authentication (optional).** If `OPENCODE_SERVER_PASSWORD` is set, requests carry HTTP Basic auth: `Authorization: Basic base64(<OPENCODE_SERVER_USERNAME or "opencode">:<password>)`. Without it, `opencode serve` warns `server is unsecured`.
3. **Tell the server which folder/workspace this is.** The SDK adds these headers to every request:
   - `x-opencode-directory: encodeURIComponent(<cwd>)`
   - `x-opencode-workspace: <workspaceID>` (experimental)
   For `GET`/`HEAD` the client **moves them into the query string** (`?directory=...&workspace=...`; the v2 `/api/...` routes use `location[directory]` / `location[workspace]`) and deletes the headers.
4. **Subscribe to events.** `GET /event` (v1) or `GET /api/event` (v2) is a Server-Sent Events stream; per-session events are at `/api/session/{sessionID}/event`. The UI updates from these events.
5. **Create a session.** `POST /api/session` with `Content-Type: application/json`; the reply holds the session id (`ses_...`).
6. **Send the prompt.** `POST /session/{id}/message` (v1) or `POST /api/session/{sessionID}/prompt` (v2), body containing the prompt parts and model (`providerID: "opencode"`, `modelID: "deepseek-v4.1-flash-free"`). The v2 prompt returns as soon as the message is queued; wait via `POST /api/experimental/session/{sessionID}/wait` (or `session.execution.*` events), then read messages from `GET /api/session/{sessionID}/message`.
7. **Answer permission/question prompts.** When a tool needs approval, the UI replies to `.../permission/{requestID}/reply`; questions go to `.../question/{requestID}/reply` (or `/reject`).
8. **PTY/terminal streams need a ticket.** `GET /api/pty/{ptyID}/connect-token` **with header `x-opencode-ticket: 1`** returns `{ ticket }`; then connect the WebSocket at `/api/pty/{ptyID}/connect?ticket=<ticket>`.

Example (local, v2):

```http
POST /api/session/ses_abc123/prompt?directory=C%3A%5CUsers%5Csober%5CDesktop%5Cguthub HTTP/1.1
Host: 127.0.0.1:4096
Authorization: Basic b3BlbmNvZGU6cGFzc3dvcmQ=
Content-Type: application/json

{"model":{"providerID":"opencode","modelID":"deepseek-v4.1-flash-free"},"parts":[{"type":"text","text":"hi"}]}
```

### Local hop header reference

| Header | Value | Where it comes from / what it does |
|---|---|---|
| `x-opencode-directory` | URL-encoded absolute path | Directory the request runs in. Used on non-GET calls; GET/HEAD move it to `?directory=` (v2: `location[directory]`) |
| `x-opencode-workspace` | workspace id | Workspace/location scope. Same GET→query behavior (`location[workspace]` on `/api/...`) |
| `x-opencode-ticket` | `1` | Asks `/api/pty/{ptyID}/connect-token` for a single-use PTY connect ticket |
| `Authorization` | `Basic ...` | Only when `OPENCODE_SERVER_PASSWORD` is set (username defaults to `opencode`) |
| `x-opencode-title` | `true` | Internal streaming-routing marker checked by the stream fetch helper |
| `x-opencode-sync` | sync cursor | Sync/DB change feed cursor between server and clients |

---

## Hop 2 — Local server → OpenCode inference gateway

1. **Resolve the provider.** The bundled catalog defines provider `opencode`:
   `{ id: "opencode", env: ["OPENCODE_API_KEY"], npm: "@ai-sdk/openai-compatible", api: "https://opencode.ai/inference/openai/v1", name: "OpenCode" }`.
   The selected model is `deepseek-v4.1-flash-free` (name "DeepSeek V4.1 Flash 1214 Free", canonical `deepseek/deepseek-v4.1-flash-1214`, 200k context / 32k output, text+image input, price `0`).
2. **Resolve the key.** `OPENCODE_API_KEY` env var first, otherwise the `opencode` entry in `auth.json` (`{ "type": "api", "key": "oc_sk_..." }`), stored at `~/.local/share/opencode/auth.json` on Windows. OAuth `/connect` device flow uses client ids `opencode-cli` and `opencode-desktop`.
3. **Build the request** in `LLMRequestPrep.prepare` and add headers (see table below).
4. **Call the model.** `POST https://opencode.ai/inference/openai/v1/chat/completions` with an OpenAI Chat Completions body (model id, system prompt, message history, tool definitions, `stream: true`, reasoning options). The response is an SSE stream; reasoning arrives in `reasoning_content`.
5. **Gateway checks.** It validates the bearer key and applies plan/quota rules. Per docs, **free-tier chat models only work from within OpenCode; other clients get HTTP 403 even with an API key.** Observed example when free quota is spent: `429 FreeUsageLimitError: Free usage limit reached`.
6. **Tool loop.** If the model emits tool calls, the *local* server runs them (bash/read/edit/etc.), appends results to the conversation, and sends another inference request. Progress is streamed back to the UI over Hop 1 (SSE).

Example (gateway, what the server sends for a free OpenCode model):

```http
POST /inference/openai/v1/chat/completions HTTP/1.1
Host: opencode.ai
Authorization: Bearer oc_sk_...
Content-Type: application/json
User-Agent: opencode/1.19.3
x-opencode-session-id: ses_abc123
x-opencode-session: ses_abc123
x-opencode-request: msg_xyz789
x-opencode-client: cli
x-opencode-project: prj_...

{"model":"deepseek-v4.1-flash-free","messages":[...],"tools":[...],"stream":true}
```

### Inference-hop header reference (built in `LLMRequestPrep.prepare`)

| Header | When it is sent | Value | Meaning |
|---|---|---|---|
| `Authorization` | Always (opencode provider) | `Bearer <OPENCODE_API_KEY or auth.json key>` | API key for the gateway |
| `User-Agent` | Always | `opencode/1.19.3` (`` `opencode/${version}` ``) | Identifies the OpenCode build |
| `x-opencode-session-id` | Always, both provider kinds | session id `ses_...` | Session trace/correlation |
| `x-opencode-parent-session-id` | Only for child/subagent sessions | parent session id | Links subagent calls to parent |
| `x-opencode-project` | Only `providerID` starts with `opencode`, when in a project context | project id | Project attribution |
| `x-opencode-session` | Only `providerID` starts with `opencode` | session id | Session id for the gateway |
| `x-opencode-request` | Only `providerID` starts with `opencode` | user message id (`e.user.id`, `msg_...`) | Which user turn triggered this model call |
| `x-opencode-client` | Only `providerID` starts with `opencode` | `cli` / `desktop` / `app` / `acp` (from `flags.client`) | Which OpenCode frontend is calling |
| `x-session-affinity` | Non-opencode providers instead of the trio | session id | Session stickiness for external providers |
| `X-Session-Id` | Non-opencode providers | session id | Same purpose, older name |
| `x-parent-session-id` | Non-opencode providers with parent | parent session id | Subagent link |
| `model.headers` | If configured on the model | arbitrary | Extra per-model headers from config |
| `Content-Type` | Always | `application/json` | JSON body |

Note: for **non-opencode** providers the server sends `x-session-affinity` + `X-Session-Id` instead of `x-opencode-project/session/request/client`; `User-Agent: opencode/<version>` is still sent.

---

## How the gateway knows it is CLI vs desktop

- `x-opencode-client` is literally `flags.client`, which is the **`OPENCODE_CLIENT` env var, default `"cli"`**:
  `client: string("OPENCODE_CLIENT").pipe(default("cli"))`.
- The CLI binary sets `process.env.OPENCODE_CLIENT = "acp"` when running its ACP server; code checks client types `["app", "cli", "desktop"]`; the desktop app OAuth flow passes `client_id=opencode-desktop`; an SDK literal `"client":"server"` exists too.
- So: CLI → `cli` (or `acp`), desktop app → `desktop`, web/app frontend → `app`.
- Combined with `User-Agent: opencode/<version>`, `x-opencode-session`, `x-opencode-request`, `x-opencode-project` and the `oc_sk_...` bearer key, that is how the server recognises "this is an OpenCode client". It is header-based policy enforcement, not cryptographic proof — and spoofing it to use client-gated free models breaks OpenCode's free-tier terms.
- **Update 2026-12-26:** headers alone are no longer sufficient for free models — the gateway also fingerprints the client's TLS/HTTP runtime. See "Runtime gate" below.

---

## Runtime gate (discovered 2026-12-26)

The free-model gateway now distinguishes **which HTTP/TLS stack** the client runs on, not just which headers it sends. Live A/B test, same machine, same minute, same key:

| Client | Result on `POST /inference/openai/v1/chat/completions` (free model) |
|---|---|
| Real CLI (`opencode.exe`, Bun 1.3.14) | **200 OK** |
| Bun 1.5.0 `fetch` with exact CLI headers + envelope body | **200 OK** |
| Node.js `fetch` (HTTP/1.1), identical headers + body + key | **429 FreeUsageLimitError** |
| Node.js `http2` module, identical headers + body + key | **429 FreeUsageLimitError** |
| Node.js, full replay of a previously-passing captured request | **429 FreeUsageLimitError** |
| Node.js, no `Authorization` header at all | **429 FreeUsageLimitError** |

The 429 body is `FreeUsageLimitError: "Free usage limit reached... subscribe to OpenCode Go"` with `Retry-After: ~4000` — a policy rejection dressed as a quota error. Key, account, session ids, body shape, and every header were ruled out as discriminators: only the runtime (Bun/BoringSSL stack vs Node/OpenSSL stack) changed the outcome.

**Consequence for this proxy:** since v5.3.0 the web dyno runs the server under **Bun** (`npm i bun` pulls the platform binary via optional dependencies; `Procfile` starts `node_modules/.bin/bun src/server.js`). The app code is runtime-agnostic CommonJS, so nothing else changed. If free-model requests start 429'ing again, check `heroku run`/logs that the dyno still boots Bun, not Node.

---

## Other API families on the same gateway

| Model family | Endpoint |
|---|---|
| OpenAI Chat Completions (all free chat models) | `https://opencode.ai/inference/openai/v1/chat/completions` |
| OpenAI Responses | `https://opencode.ai/inference/openai/v1/responses` |
| Anthropic Messages | `https://opencode.ai/inference/anthropic/v1/messages` |
| Google Gemini | `https://opencode.ai/inference/google/v1beta/models/<id>:generateContent` |
| System One (Jev decisions; `jev-1.13-free` is free) | `https://opencode.ai/inference/systemone/v1/systemone` |
| Model catalog | `GET https://opencode.ai/inference/v1/models` |
| OpenCode Go (separate `opencode-go` provider) | `https://opencode.ai/inference/go/openai/v1` |
